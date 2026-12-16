/** 非流式模拟验收解析器；缺失用量不能当作免费请求。生产流式协议仍需单独验收。 */
import { usageFromJson, type TokenUsage } from './usage'
import { assertMirror } from './live-meter'
type Obj=Record<string,unknown>
const obj=(x:unknown):Obj=>{if(!x||typeof x!=='object'||Array.isArray(x))throw new Error('响应结构无效');return x as Obj}
function token(x:unknown){if(typeof x!=='number'||!Number.isSafeInteger(x)||x<0)throw new Error('用量字段无效');return x}
export function strictUsage(body:unknown,expectedModel:string,protocol:'openai'|'anthropic'):TokenUsage{
 const b=obj(body)
 if(b.model!==expectedModel||b.error)throw new Error('响应模型不匹配或返回错误')
 const u=obj(b.usage)
 if(protocol==='openai'){
  const prompt=token(u.prompt_tokens),completion=token(u.completion_tokens)
  if(u.prompt_tokens_details!=null){
   const d=obj(u.prompt_tokens_details)
   if(d.cached_tokens!=null&&token(d.cached_tokens)>prompt)throw new Error('缓存用量超过输入总量')
  }
  // 中转站可能同时给两套字段名：只接受数值完全一致的镜像字段（见 live-meter.ts assertMirror）
  assertMirror(u,{input_tokens:prompt,output_tokens:completion,cache_creation_input_tokens:0,cache_read_input_tokens:0})
 }else{
  token(u.input_tokens);token(u.output_tokens)
  for(const k of ['cache_read_input_tokens','cache_creation_input_tokens'])if(k in u)token(u[k])
  if('prompt_tokens' in u||'completion_tokens' in u)throw new Error('混合协议用量')
 }
 return usageFromJson(b).usage
}
