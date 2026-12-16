import { normalizePrices, checkCnyMargin, type CnyPrices } from './cny'
import { requireSingleChannel, type ChannelEvidence } from '../newapi/model-availability'
export const MIN_MARGIN=5
export const TARGET_MARGIN=45.45
export function evaluatePublish(input:{prices:CnyPrices;costs:CnyPrices;version:number;contextWindow:number;maxPromptTokens:number|null;productGroup:string;upstreamGroup:string;upstreamModel:string;channelId:number;channels:ChannelEvidence[];now?:number}){
  if(!Number.isSafeInteger(input.version)||input.version<1)throw new Error('请先保存人民币售价')
  if(!input.productGroup||input.productGroup==='unassigned')throw new Error('请先明确分配产品分组')
  if(input.maxPromptTokens===null||!Number.isSafeInteger(input.maxPromptTokens)||input.maxPromptTokens<=0||input.maxPromptTokens>input.contextWindow)throw new Error('缺少已确认的上下文计价上限')
  const prices=normalizePrices(input.prices),costs=normalizePrices(input.costs)
  for(const k of ['cacheRead','cacheWrite'] as const)if(prices[k]===null&&costs[k]!==null)throw new Error('缓存能力与价格不匹配: '+k)
  const issue=checkCnyMargin(prices,[costs],MIN_MARGIN)
  if(issue)throw new Error(issue)
  const channel=requireSingleChannel(input.channels,input.upstreamGroup,input.upstreamModel,input.channelId,input.now)
  const margins=(['input','output','cacheRead','cacheWrite'] as const).flatMap(k=>{
    const s=prices[k],c=costs[k]
    return s===null||c===null||Number(s)===0?[]:[(1-Number(c)/Number(s))*100]
  })
  const worst=margins.length?Math.min(...margins):null
  return {channelId:channel.id,channelName:channel.name,worstMargin:worst,targetMet:worst!==null&&worst>=TARGET_MARGIN-0.000001}
}

/** 3A 真实直连：不依赖 new-api 渠道目录，证据来自真实探测请求；价格、上下文与毛利护栏相同。 */
export function evaluateLivePublish(input:{prices:CnyPrices;costs:CnyPrices;version:number;contextWindow:number;maxPromptTokens:number|null;productGroup:string}){
  if(!Number.isSafeInteger(input.version)||input.version<1)throw new Error('请先保存人民币售价')
  if(!input.productGroup||input.productGroup==='unassigned')throw new Error('请先明确分配产品分组')
  if(input.maxPromptTokens===null||!Number.isSafeInteger(input.maxPromptTokens)||input.maxPromptTokens<=0||input.maxPromptTokens>input.contextWindow)throw new Error('缺少已确认的上下文计价上限')
  const prices=normalizePrices(input.prices),costs=normalizePrices(input.costs)
  for(const k of ['cacheRead','cacheWrite'] as const)if(prices[k]===null&&costs[k]!==null)throw new Error('缓存能力与价格不匹配: '+k)
  const issue=checkCnyMargin(prices,[costs],MIN_MARGIN)
  if(issue)throw new Error(issue)
  const margins=(['input','output','cacheRead','cacheWrite'] as const).flatMap(k=>{
    const s=prices[k],c=costs[k]
    return s===null||c===null||Number(s)===0?[]:[(1-Number(c)/Number(s))*100]
  })
  const worst=margins.length?Math.min(...margins):null
  return {worstMargin:worst,targetMet:worst!==null&&worst>=TARGET_MARGIN-0.000001}
}
