/** 2A 仅内部模拟调用，不能被公开路由调用。请求 ID 必须由服务端生成。 */
import { and,eq,inArray,sql,gte } from 'drizzle-orm'
import { db } from '../db'
import { users,apiKeys,models,creditLedger,requestBudgets,usageCharges,modelPublishChecks } from '../db/schema'
import { normalizePrices,type PriceSnapshot } from '../pricing/cny'
import { maxCharge } from './budget-math'
export const heldStates=['pending','review']
export function sameSnapshot(a:PriceSnapshot,b:PriceSnapshot){
 const x=normalizePrices(a.prices),y=normalizePrices(b.prices),c=normalizePrices(a.cost),d=normalizePrices(b.cost)
 return a.modelId===b.modelId&&a.version===b.version&&a.costGroup===b.costGroup&&a.maxPromptTokens===b.maxPromptTokens&&(['input','output','cacheRead','cacheWrite'] as const).every(k=>x[k]===y[k]&&c[k]===d[k])
}
export async function reserveMockBudget(input:{requestId:string;userId:string;keyId:string;checkId:string;maxInput:number;maxOutput:number}){
 return db.transaction(async tx=>{
  const [user]=await tx.select().from(users).where(eq(users.id,input.userId)).for('update')
  if(!user||user.status!=='active')throw new Error('用户不可用')
  const [key]=await tx.select().from(apiKeys).where(and(eq(apiKeys.id,input.keyId),eq(apiKeys.userId,input.userId))).for('update')
  if(!key||key.status!=='active')throw new Error('密钥不可用')
  const [previous]=await tx.select().from(requestBudgets).where(eq(requestBudgets.requestId,input.requestId))
  if(previous){
   if(previous.userId!==input.userId||previous.keyId!==input.keyId||previous.checkId!==input.checkId||previous.maxInput!==input.maxInput||previous.maxOutput!==input.maxOutput)throw new Error('请求 ID 冲突')
   return {budget:previous,created:false}
  }
  const [charged]=await tx.select({id:usageCharges.requestId}).from(usageCharges).where(eq(usageCharges.requestId,input.requestId))
  if(charged)throw new Error('请求已经结算')
  const [check]=await tx.select().from(modelPublishChecks).where(eq(modelPublishChecks.id,input.checkId))
  if(!check||check.source!=='mock'||check.status!=='mock_approved'||check.expiresAt.getTime()<=Date.now()||check.productGroup!==key.productGroup)throw new Error('模拟审批无效或已过期')
  const [model]=await tx.select().from(models).where(eq(models.id,check.modelRowId)).for('update')
  if(!model||model.priceVersion!==check.priceVersion||model.maxPricedPromptTokens!==check.maxPromptTokens||model.contextWindow!==check.contextWindow||model.status!=='disabled')throw new Error('模型价格或状态已变化')
  const snapshot:PriceSnapshot={modelId:model.modelId,version:check.priceVersion,prices:check.prices,cost:check.costs,costGroup:check.upstreamGroup,maxPromptTokens:check.maxPromptTokens}
  const reservedMicroCny=maxCharge(snapshot,input.maxInput,input.maxOutput)
  const [balance]=await tx.select({total:sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}),0)`}).from(creditLedger).where(eq(creditLedger.userId,input.userId))
  const [held]=await tx.select({total:sql<string>`coalesce(sum(${requestBudgets.reservedMicroCny}),0)`}).from(requestBudgets).where(and(eq(requestBudgets.userId,input.userId),inArray(requestBudgets.status,heldStates)))
  if(BigInt(balance.total)-BigInt(held.total)<BigInt(reservedMicroCny))throw new Error('可用余额不足')
  if(key.dailyLimitMicroCny!==null){
   const today=new Date().toISOString().slice(0,10)+'T00:00:00.000Z'
   const [spent]=await tx.select({total:sql<string>`coalesce(sum(${usageCharges.revenueMicroCny}),0)`}).from(usageCharges).where(and(eq(usageCharges.keyId,key.id),gte(usageCharges.createdAt,new Date(today))))
   const [keyHeld]=await tx.select({total:sql<string>`coalesce(sum(${requestBudgets.reservedMicroCny}),0)`}).from(requestBudgets).where(and(eq(requestBudgets.keyId,key.id),inArray(requestBudgets.status,heldStates)))
   if(BigInt(spent.total)+BigInt(keyHeld.total)+BigInt(reservedMicroCny)>BigInt(key.dailyLimitMicroCny))throw new Error('超过密钥每日限额')
  }
  const [budget]=await tx.insert(requestBudgets).values({...input,snapshot,reservedMicroCny}).returning()
  return {budget,created:true}
 })
}
/** 模拟调用结果未知不能释放；仅内部已证实未发送/无用量时才释放。 */
export async function finishBudget(userId:string,requestId:string,outcome:'not_dispatched'|'confirmed_no_usage'|'unknown'){
 return db.transaction(async tx=>{
  const [user]=await tx.select({id:users.id}).from(users).where(eq(users.id,userId)).for('update')
  if(!user)throw new Error('用户不存在')
  const [b]=await tx.select().from(requestBudgets).where(and(eq(requestBudgets.requestId,requestId),eq(requestBudgets.userId,userId))).for('update')
  if(!b)throw new Error('预算不存在')
  if(b.status==='settled'||b.status==='released')return b.status
  if(b.status==='review'&&outcome==='not_dispatched')throw new Error('未知请求需明确对账证据')
  const status=outcome==='unknown'?'review':'released'
  await tx.update(requestBudgets).set({status,reason:outcome,updatedAt:new Date()}).where(eq(requestBudgets.requestId,requestId))
  return status
 })
}
