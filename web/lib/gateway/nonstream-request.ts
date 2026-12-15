import type { RouteProtocol } from './route-types'
export const MAX_REQUEST_BYTES=64*1024
export const MAX_RESPONSE_BYTES=1024*1024
type Obj=Record<string,unknown>
export class RequestFault extends Error{}
function fail(message:string):never{throw new RequestFault(message)}
export function object(value:unknown):Obj{
 if(!value||typeof value!=='object'||Array.isArray(value))return fail('必须是 JSON 对象')
 return value as Obj
}
/** 读取流时即限制大小，不依赖 Content-Length。 */
export async function boundedJson(body:ReadableStream<Uint8Array>|null,limit:number):Promise<unknown>{
 if(!body)return fail('缺少 JSON 请求或响应')
 const reader=body.getReader();const decoder=new TextDecoder('utf-8',{fatal:true});let size=0,text=''
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)return fail('JSON 体积超限');text+=decoder.decode(value,{stream:true})}
  text+=decoder.decode();return JSON.parse(text)
 }catch(e){if(e instanceof RequestFault)throw e;return fail('JSON 读取或解析失败')}
 finally{try{await reader.cancel()}catch{}reader.releaseLock()}
}
export function parseNonstream(value:unknown,protocol:RouteProtocol){
 const b=object(value)
 const allowed=protocol==='openai'?['model','messages','max_tokens','max_completion_tokens','stream','temperature','top_p']:['model','messages','max_tokens','stream','system','temperature','top_p']
 if(Object.keys(b).some(k=>!allowed.includes(k)))return fail('当前仅支持基础纯文本非流式参数')
 if(typeof b.model!=='string'||! /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(b.model))return fail('模型 ID 无效')
 if(b.stream!==undefined&&b.stream!==false)return fail('流式请求将在 2D 支持')
 if(b.max_tokens!==undefined&&b.max_completion_tokens!==undefined)return fail('只能指定一种输出上限')
 const maxOutput=b.max_completion_tokens??b.max_tokens
 if(typeof maxOutput!=='number'||!Number.isSafeInteger(maxOutput)||maxOutput<1||maxOutput>8192)return fail('必须显式填写 1–8192 的输出 Token 上限')
 if(!Array.isArray(b.messages)||b.messages.length<1||b.messages.length>100)return fail('消息数量须为 1–100')
 const roles=protocol==='openai'?['system','user','assistant']:['user','assistant']
 const messages=b.messages.map(v=>{
  const m=object(v)
  if(Object.keys(m).some(k=>k!=='role'&&k!=='content')||typeof m.role!=='string'||!roles.includes(m.role)||typeof m.content!=='string')return fail('仅支持文本消息')
  return {role:m.role,content:m.content}
 })
 if(b.system!==undefined&&typeof b.system!=='string')return fail('仅支持文本 system')
 for(const k of ['temperature','top_p'])if(b[k]!==undefined&&(typeof b[k]!=='number'||!Number.isFinite(b[k])||Number(b[k])<0||Number(b[k])>(k==='temperature'?2:1)))return fail('采样参数无效')
 return {model:b.model,maxOutput,payload:{model:b.model,messages,stream:false,...(b.max_completion_tokens!==undefined?{max_completion_tokens:maxOutput}:{max_tokens:maxOutput}),...(b.system!==undefined?{system:b.system}:{}),...(b.temperature!==undefined?{temperature:b.temperature}:{}),...(b.top_p!==undefined?{top_p:b.top_p}:{})}}
}
