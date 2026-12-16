import type { CnyPrices } from '../pricing/cny'
import { isCredentialRef } from './credentials'
export type RouteProtocol='openai'|'anthropic'
export type RouteAuth='bearer'|'x-api-key'|'raw'
export type RouteConfig={
 mode:'mock'|'real'; provider:string; origin:string; upstreamGroup:string; upstreamModel:string;
 channelId:number; protocol:RouteProtocol; authStyle:RouteAuth; credentialRef:string|null;
 costs:CnyPrices; evidence:string;
}
export type RouteSnapshot=RouteConfig & { bindingId:string; revision:number; modelId:string; productGroup:string; priceVersion:number; checkId:string; maxPromptTokens:number }
export const MOCK_ORIGIN='http://127.0.0.1:55440'
/** URL 仅作为配置数据；2B 禁止请求真实地址或读取真实密钥。 */
export function validateRoute(c:RouteConfig):RouteConfig{
 if(c.mode!=='mock'&&c.mode!=='real')throw new Error('路由环境无效')
 if(!/^[a-z][a-z0-9-]{1,63}$/.test(c.provider))throw new Error('供应商标识无效')
 if(!c.upstreamGroup.trim()||c.upstreamGroup.length>100||c.upstreamGroup.includes(','))throw new Error('必须指定单一上游分组')
 if(!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(c.upstreamModel))throw new Error('上游模型 ID 无效')
 if(!Number.isSafeInteger(c.channelId)||c.channelId<1||c.channelId>2147483647)throw new Error('渠道编号无效')
 if(!['openai','anthropic'].includes(c.protocol)||!['bearer','x-api-key','raw'].includes(c.authStyle))throw new Error('协议或鉴权方式无效')
 const url=new URL(c.origin)
 if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||c.origin.trim()!==c.origin)throw new Error('上游地址只允许根地址，不含凭据或参数')
 if(c.mode==='mock'){
  if(url.origin!==MOCK_ORIGIN||c.credentialRef!==null||c.provider!=='local-mock')throw new Error('模拟路由仅允许本机固定地址且不使用密钥')
 }else{
  if(url.protocol!=='https:'||url.port||!url.hostname.includes('.')||url.hostname.endsWith('.')||! /^[a-z0-9.-]+$/.test(url.hostname)||/^\d[\d.]*$/.test(url.hostname)||/\.(local|internal|localhost)$/.test(url.hostname))throw new Error('真实草稿只接受 HTTPS 域名根地址；不允许 IP 或本地地址')
  if(!isCredentialRef(c.credentialRef))throw new Error('仅接受专用环境变量名称或后台加密凭据引用，不得填写密钥明文')
 }
 if(c.evidence.trim().length<5||c.evidence.length>500)throw new Error('请填写成本来源说明')
 return {...c,origin:url.origin,upstreamGroup:c.upstreamGroup.trim(),evidence:c.evidence.trim()}
}
export function routePath(protocol:RouteProtocol){return protocol==='openai'?'/v1/chat/completions':'/v1/messages'}
/** 3A：生产部署模式禁止模拟路由；真实路由需显式开关。 */
export function liveGatewayEnabled(){return process.env.YUNMENG_LIVE_GATEWAY==='on'}
export function productionMode(){return process.env.YUNMENG_DEPLOY_MODE==='production'}
/** 上游可能返回带日期的快照名（gpt-4o → gpt-4o-2024-08-06），只接受同名或其日期快照。 */
export function upstreamModelMatches(alias:string,returned:unknown){
 return typeof returned==='string'&&(returned===alias||(returned.startsWith(alias+'-')&&/^\d{4}-?\d{2}-?\d{2}$/.test(returned.slice(alias.length+1))))
}
