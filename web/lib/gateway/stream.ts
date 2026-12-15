/** 2D 内部纯文本 SSE 模拟网关；公开 /v1 保持关闭。 */
import { randomUUID } from 'node:crypto'
import { extractKey,hashKey } from '../keys'
import { findActiveKeyByHash,touchKeyUsed } from '../db/queries/keys'
import { checkRate } from '../rate-limit'
import { resolveMockRoute } from './route-store'
import { reserveMockBudget,claimMockDispatch,finishBudget } from './budget'
import { recordCnyUsage } from './meter'
import { MOCK_ORIGIN,routePath,type RouteProtocol } from './route-types'
import { boundedJson,MAX_REQUEST_BYTES } from './nonstream-request'
import { parseStream } from './stream-request'
import { readSse,encodeSse } from './sse'
import { StreamUsage } from './stream-usage'
const reply=(status:number,message:string,protocol:RouteProtocol,id?:string)=>{
 const type=status===401?'authentication_error':status===429?'rate_limit_error':status>=500?'api_error':'invalid_request_error'
 return Response.json(protocol==='anthropic'?{type:'error',error:{type,message}}:{error:{type,message,code:type}},{status,headers:{'Cache-Control':'no-store',...(id?{'x-request-id':id}:{})}})
}
export async function handleMockStream(req:Request,protocol:RouteProtocol):Promise<Response>{
 const requestId=randomUUID()
 if(req.method!=='POST')return reply(405,'仅支持 POST',protocol)
 const plaintext=extractKey(req.headers)
 if(!plaintext||plaintext.length>256)return reply(401,'无效 API Key',protocol)
 let found:Awaited<ReturnType<typeof findActiveKeyByHash>>
 try{found=await findActiveKeyByHash(hashKey(plaintext))}catch{return reply(503,'鉴权暂不可用',protocol)}
 if(!found)return reply(401,'无效或禁用 API Key',protocol)
 try{if(!(await checkRate('mock-nonstream:'+found.key.id,60,60)).ok)return reply(429,'请求过于频繁',protocol)}catch{return reply(503,'限流服务暂不可用',protocol)}
 let parsed:ReturnType<typeof parseStream>
 try{parsed=parseStream(await boundedJson(req.body,MAX_REQUEST_BYTES),protocol)}catch{return reply(400,'请求格式无效或参数尚不支持',protocol)}
 let route:Awaited<ReturnType<typeof resolveMockRoute>>
 try{route=await resolveMockRoute({userId:found.user.id,keyId:found.key.id,modelId:parsed.model,protocol})}catch{return reply(503,'模型路由未就绪',protocol)}
 if(route.mode!=='mock'||route.origin!==MOCK_ORIGIN||route.credentialRef!==null)return reply(503,'真实调用尚未开放',protocol)
 let budget:Awaited<ReturnType<typeof reserveMockBudget>>['budget']
 try{
  // 暂按全量已确认输入上限预占；不能把字符数当作可靠 Token 上限。
  const result=await reserveMockBudget({requestId,userId:found.user.id,keyId:found.key.id,checkId:route.checkId,maxInput:route.maxPromptTokens,maxOutput:parsed.maxOutput,binding:{id:route.bindingId,revision:route.revision}})
  if(!result.created)return reply(409,'请求已存在',protocol,requestId)
  budget=result.budget
 }catch(e){const msg=e instanceof Error?e.message:'';return reply(/余额不足/.test(msg)?402:/每日限额|并发/.test(msg)?429:503,/余额不足/.test(msg)?'可用余额不足':/每日限额|并发/.test(msg)?'超过每日限额或并发上限':'预算不可用',protocol,requestId)}
 const failAfterReserve=async(dispatched:boolean)=>{
  try{await finishBudget(found!.user.id,requestId,dispatched?'unknown':'not_dispatched')}catch{/* 失败仍保留预占，不能假定已释放 */}
  return reply(503,dispatched?'上游结果待对账，请勿自动重试':'请求未派发或派发状态待核对',protocol,requestId)
 }
 if(req.signal.aborted)return failAfterReserve(false)
 // 认领事务异常可能已提交，因此不能将其当作确定未派发。
 try{budget=await claimMockDispatch(found.user.id,requestId)}catch{return failAfterReserve(true)}
 const aborter=new AbortController()
 const signal=AbortSignal.any([aborter.signal,req.signal,AbortSignal.timeout(30000)])
 const markUnknown=async()=>{try{await finishBudget(found!.user.id,requestId,'unknown')}catch{}}
 const onAbort=()=>{void markUnknown()}
 signal.addEventListener('abort',onAbort,{once:true})
 try{
  const bound=budget.route
  if(!bound||bound.mode!=='mock'||bound.origin!==MOCK_ORIGIN||bound.credentialRef!==null||bound.protocol!==protocol)throw new Error('派发绑定不一致')
  const upstream=await fetch(MOCK_ORIGIN+routePath(protocol),{method:'POST',headers:{'Content-Type':'application/json','Accept':'text/event-stream',...(protocol==='anthropic'?{'anthropic-version':'2023-06-01'}:{})},body:JSON.stringify({...parsed.payload,model:bound.upstreamModel}),redirect:'error',cache:'no-store',signal})
  if(!upstream.ok||!upstream.body||!upstream.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')){await upstream.body?.cancel();throw new Error('上游 SSE 不可用')}
  const events=readSse(upstream.body,signal),meter=new StreamUsage(protocol,bound.upstreamModel,parsed.model)
  let closed=false,settled=false
  const terminate=()=>{signal.removeEventListener('abort',onAbort);aborter.abort()}
  const body=new ReadableStream<Uint8Array>({
   async pull(controller){
    if(closed)return
    try{
     while(true){
      signal.throwIfAborted()
      const next=await events.next()
      if(next.done){
       const result=meter.complete()
       signal.throwIfAborted()
       await recordCnyUsage({requestId,userId:found!.user.id,keyId:found!.key.id,requestedModel:parsed.model,snapshot:budget.snapshot,requireBudget:true},result.usage)
       settled=true
       if(closed)return
       for(const f of result.terminal)controller.enqueue(encodeSse(f))
       closed=true;controller.close();terminate()
       try{await touchKeyUsed(found!.key.id)}catch{}
       return
      }
      const frame=meter.accept(next.value)
      if(frame){if(!closed)controller.enqueue(encodeSse(frame));return}
     }
    }catch{
     if(!settled)await markUnknown()
     if(!closed){
      const error={type:'api_error',message:'流式请求结果待对账，请勿自动重试'}
      controller.enqueue(encodeSse({event:protocol==='anthropic'?'error':null,data:JSON.stringify(protocol==='anthropic'?{type:'error',error}:{error})}))
      closed=true;controller.close()
     }
     terminate();try{await events.return(undefined)}catch{}
    }
   },
   async cancel(){
    closed=true;terminate()
    if(!settled)await markUnknown()
    try{await events.return(undefined)}catch{}
   }
  })
  return new Response(body,{headers:{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform','x-request-id':requestId}})
 }catch{signal.removeEventListener('abort',onAbort);aborter.abort();return failAfterReserve(true)}
}
