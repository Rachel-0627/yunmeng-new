/** 2F 纯安全策略：不解析 DNS、不读密钥、不发网络请求。真实连接必须使用返回的固定 IP，保留 TLS hostname。 */
import { isIPv4 } from 'node:net'
import { validateRoute,routePath,type RouteConfig } from './route-types'
export type AllowedEgress={provider:string;origin:string;credentialRef:string;protocol:RouteConfig['protocol'];authStyle:RouteConfig['authStyle'];upstreamGroup:string}
export function isPublicV4(ip:string){
 if(!isIPv4(ip))return false
 const [a,b,c]=ip.split('.').map(Number)
 return !(a===0||a===10||a===127||a>=224||a===100&&b>=64&&b<=127||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0||b===88&&c===99)||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113)
}
export function planEgress(config:RouteConfig,allowlist:AllowedEgress[],resolvedAddresses:string[]){
 const c=validateRoute(config)
 if(c.mode!=='real'||!c.credentialRef)throw new Error('仅真实草稿适用')
 const allowed=allowlist.filter(a=>a.provider===c.provider&&a.origin===c.origin&&a.credentialRef===c.credentialRef&&a.protocol===c.protocol&&a.authStyle===c.authStyle&&a.upstreamGroup===c.upstreamGroup)
 if(allowed.length!==1)throw new Error('没有唯一明确的服务端出口授权')
 if(!resolvedAddresses.length||resolvedAddresses.length>32||resolvedAddresses.some(ip=>!isPublicV4(ip)))throw new Error('DNS 地址不在允许的公网 IPv4 范围')
 return {hostname:new URL(c.origin).hostname,port:443,pinnedAddress:resolvedAddresses[0],path:routePath(c.protocol),credentialRef:c.credentialRef,redirect:'error' as const}
}
