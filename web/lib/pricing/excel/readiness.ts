/** 2E 离线接入准备度。无 DB、网络或凭据读取，不等价于真实渠道验收。 */
import { z } from 'zod'
import { normalizePrices,checkCnyMargin } from '../cny'
import { validateRoute,type RouteConfig } from '../../gateway/route-types'
import type { ExcelRow } from './types'
const costs=z.object({input:z.string(),output:z.string(),cacheRead:z.string().nullable(),cacheWrite:z.string().nullable()}).strict()
const manifestRow=z.object({
 modelId:z.string().min(1).max(80),productGroup:z.string().min(1).max(100),
 provider:z.string(),origin:z.string(),upstreamGroup:z.string(),upstreamModel:z.string(),channelId:z.number().int().positive(),
 protocol:z.enum(['openai','anthropic']),authStyle:z.enum(['bearer','x-api-key','raw']),credentialRef:z.string(),
 costs,evidence:z.string(),maxPromptTokens:z.number().int().positive().max(10000000),
 maxOutputTokens:z.number().int().positive().max(8192),
}).strict()
export const manifestSchema=z.array(manifestRow).max(1000)
export type ManifestRow=z.infer<typeof manifestRow>
const pending=(s:string)=>/^(pending|unassigned|待定|待确认|待分配)$/i.test(s.trim())
export type ReadinessRow={modelId:string;row:number;status:'blocked'|'ready_for_manual_test';issues:string[];worstMarginPct:number|null;targetMet:boolean|null}
export function assessReadiness(rows:ExcelRow[],input:unknown){
 const manifest=manifestSchema.parse(input)
 const map=new Map<string,ManifestRow>(),ids=new Set(rows.map(r=>r.modelId))
 for(const m of manifest){
  if(map.has(m.modelId))throw new Error('渠道清单存在重复模型: '+m.modelId)
  if(!ids.has(m.modelId))throw new Error('渠道清单模型不在价格表: '+m.modelId)
  map.set(m.modelId,m)
 }
 const result:ReadinessRow[]=rows.map(row=>{
  const m=map.get(row.modelId)
  if(!m)return {modelId:row.modelId,row:row.row,status:'blocked',issues:['尚未确认上游分组、模型、渠道及成本'],worstMarginPct:null,targetMet:null}
  const issues:string[]=[]
  let worst:number|null=null
  if([m.productGroup,m.provider,m.upstreamGroup,m.upstreamModel].some(v=>!v.trim()||pending(v)))issues.push('产品分组或上游信息待确认')
  try{
   const config:RouteConfig=validateRoute({mode:'real',provider:m.provider,origin:m.origin,upstreamGroup:m.upstreamGroup,upstreamModel:m.upstreamModel,channelId:m.channelId,protocol:m.protocol,authStyle:m.authStyle,credentialRef:m.credentialRef,costs:normalizePrices(m.costs),evidence:m.evidence})
   const sale=normalizePrices(row.prices),cost=config.costs
   for(const k of ['cacheRead','cacheWrite'] as const)if((sale[k]===null)!==(cost[k]===null))issues.push('缓存费率与成本不匹配: '+k)
   const issue=checkCnyMargin(sale,[cost],5);if(issue)issues.push(issue)
   const margin=(['input','output','cacheRead','cacheWrite'] as const).flatMap(k=>{
    const a=sale[k],b=cost[k];return a===null||b===null||Number(a)===0?[]:[100*(1-Number(b)/Number(a))]
   })
   worst=margin.length?Math.min(...margin):null
  }catch{issues.push('渠道配置或人民币成本无效；请核对根地址、环境变量名称、证据与费率')}
  return {modelId:row.modelId,row:row.row,status:issues.length?'blocked':'ready_for_manual_test',issues,worstMarginPct:worst===null?null:Math.round(worst*10000)/10000,targetMet:worst===null?null:worst>=45.45}
 })
 return {total:result.length,blocked:result.filter(r=>r.status==='blocked').length,readyForManualTest:result.filter(r=>r.status==='ready_for_manual_test').length,realCalls:0,rows:result}
}
