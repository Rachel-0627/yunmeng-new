/** 3A 统一上游派发：模拟路由走本机固定地址；真实路由走安全出口并在此读取凭据。 */
import { MOCK_ORIGIN,liveGatewayEnabled,productionMode,type RouteSnapshot } from './route-types'
import { egressFetch,notSent } from './egress'
import { readCredential } from './credentials'
/** Anthropic beta 头白名单：不放行会改变计价的功能（如 1M 上下文）。 */
const ANTHROPIC_BETAS=new Set(['interleaved-thinking-2025-05-14','fine-grained-tool-streaming-2025-05-14','token-efficient-tools-2025-02-19','prompt-caching-2024-07-31',
 // Claude Code 新版：对话中途的 system 消息、effort 档位（只影响行为，按实际用量计费）
 'mid-conversation-system-2026-04-07','effort-2025-11-24'])
export function forwardedHeaders(route:Pick<RouteSnapshot,'protocol'>,clientHeaders?:Headers):Record<string,string>{
 if(route.protocol!=='anthropic'||!clientHeaders)return {}
 const beta=(clientHeaders.get('anthropic-beta')??'').split(',').map(x=>x.trim()).filter(x=>ANTHROPIC_BETAS.has(x))
 return beta.length?{'anthropic-beta':[...new Set(beta)].join(',')}:{}
}
export async function dispatchUpstream(route:RouteSnapshot,input:{path:string;payload:unknown;stream:boolean;signal:AbortSignal;clientHeaders?:Headers}):Promise<Response>{
 const body=JSON.stringify(input.payload)
 const extra={...(input.stream?{Accept:'text/event-stream'}:{}),...forwardedHeaders(route,input.clientHeaders)}
 if(route.mode==='mock'){
  if(productionMode()||route.origin!==MOCK_ORIGIN||route.credentialRef!==null)throw new Error('模拟路由绑定无效')
  return fetch(MOCK_ORIGIN+input.path,{method:'POST',headers:{'Content-Type':'application/json',...extra,...(route.protocol==='anthropic'?{'anthropic-version':'2023-06-01'}:{})},body,redirect:'error',cache:'no-store',signal:input.signal})
 }
 if(!liveGatewayEnabled())throw new Error('真实调用仍关闭')
 let credential:string
 try{credential=await readCredential(route.credentialRef)}catch(e){throw notSent(e)}
 return egressFetch(route,{method:'POST',path:input.path,headers:extra,body,signal:input.signal,credential})
}
