import { and, eq, desc } from 'drizzle-orm'
import { db } from '../db'
import { models, productGroupSettings } from '../db/schema-models'
import { modelPublishChecks } from '../db/schema-publish'
import { readCnyPrices } from './cny-store'
import { normalizePrices, type CnyPrices } from './cny'
import { evaluatePublish } from './publish-guard'
import { readDevChannels } from '../newapi/model-availability'
import { invalidateModelCache } from './registry'
const equal=(a:CnyPrices,b:CnyPrices)=>(['input','output','cacheRead','cacheWrite'] as const).every(k=>a[k]===b[k])
export async function getLatestCheck(modelRowId:string){
 const [check]=await db.select().from(modelPublishChecks).where(eq(modelPublishChecks.modelRowId,modelRowId)).orderBy(desc(modelPublishChecks.createdAt)).limit(1)
 return check??null
}
export async function checkModel(input:{modelRowId:string;expectedVersion:number;productGroup:string;upstreamModel:string;upstreamGroup:string;channelId:number;costs:CnyPrices;evidence:string;actorId:string}){
 if(!input.actorId||input.evidence.trim().length<5||input.evidence.length>500)throw new Error('请填写成本来源说明')
 const costs=normalizePrices(input.costs)
 const channels=await readDevChannels()
 return db.transaction(async tx=>{
  const [row]=await tx.select().from(models).where(eq(models.id,input.modelRowId)).for('update')
  if(!row||row.status!=='disabled'||row.priceVersion!==input.expectedVersion)throw new Error('模型状态或价格版本已变化，请刷新')
  const [group]=await tx.select().from(productGroupSettings).where(eq(productGroupSettings.groupId,input.productGroup))
  if(!group||group.groupId==='unassigned')throw new Error('请选择已创建的产品分组')
  const prices=readCnyPrices(row)
  if(!prices)throw new Error('人民币售价未配置')
  const report=evaluatePublish({prices,costs,version:row.priceVersion,contextWindow:row.contextWindow,maxPromptTokens:row.maxPricedPromptTokens,productGroup:group.groupId,upstreamGroup:input.upstreamGroup,upstreamModel:input.upstreamModel,channelId:input.channelId,channels})
  // 仅记录模拟检查；不自动分配真实上游，不改变模型状态。
  const [check]=await tx.insert(modelPublishChecks).values({modelRowId:row.id,priceVersion:row.priceVersion,productGroup:group.groupId,upstreamModel:input.upstreamModel,upstreamGroup:input.upstreamGroup,channelId:input.channelId,costs,prices,maxPromptTokens:row.maxPricedPromptTokens!,contextWindow:row.contextWindow,evidence:input.evidence.trim(),actorId:input.actorId,expiresAt:new Date(Date.now()+5*60*1000)}).returning()
  return {check,report}
 })
}
/** 模拟上架审批：不将模型变成真实 active。价格、渠道、证据过期即拒绝。 */
export async function approveMockCheck(checkId:string,actorId:string){
 if(!actorId)throw new Error('未授权')
 const channels=await readDevChannels()
 const result=await db.transaction(async tx=>{
  const [check]=await tx.select().from(modelPublishChecks).where(and(eq(modelPublishChecks.id,checkId),eq(modelPublishChecks.actorId,actorId))).for('update')
  if(!check||check.source!=='mock'||check.status!=='checked'||check.expiresAt.getTime()<=Date.now())throw new Error('预检不存在、已使用或过期')
  const [row]=await tx.select().from(models).where(eq(models.id,check.modelRowId)).for('update')
  if(!row||row.status!=='disabled'||row.priceVersion!==check.priceVersion||row.contextWindow!==check.contextWindow||row.maxPricedPromptTokens!==check.maxPromptTokens)throw new Error('模型或价格版本已变化')
  const [group]=await tx.select().from(productGroupSettings).where(eq(productGroupSettings.groupId,check.productGroup))
  if(!group)throw new Error('产品分组已变化')
  const prices=readCnyPrices(row)
  if(!prices||!equal(prices,normalizePrices(check.prices)))throw new Error('价格已变化')
  evaluatePublish({prices,costs:check.costs,version:row.priceVersion,contextWindow:row.contextWindow,maxPromptTokens:row.maxPricedPromptTokens,productGroup:check.productGroup,upstreamGroup:check.upstreamGroup,upstreamModel:check.upstreamModel,channelId:check.channelId,channels})
  await tx.update(modelPublishChecks).set({status:'mock_approved',approvedAt:new Date()}).where(eq(modelPublishChecks.id,check.id))
  return {modelId:row.modelId,status:'mock_approved' as const}
 })
 invalidateModelCache()
 return result
}
