/** 2A 仅内部模拟调用，不能被公开路由调用。请求 ID 必须由服务端生成。 */
import { and,eq,inArray,sql,gte } from 'drizzle-orm'
import { db } from '../db'
import { users,apiKeys,models,creditLedger,requestBudgets,usageCharges,modelPublishChecks,modelRoutes,productGroupSettings } from '../db/schema'
import { normalizePrices,type PriceSnapshot } from '../pricing/cny'
import { effectiveTier,tierSnapshot } from '../pricing/tiers'
import { ratesFor } from '../pricing/member-prices'
import { assertBinding,resolveRoute } from './route-store'
import { validateRoute,liveGatewayEnabled } from './route-types'
import type { RouteSnapshot,RouteProtocol } from './route-types'
import { maxCharge } from './budget-math'
export const heldStates=['pending','review']
export function sameSnapshot(a:PriceSnapshot,b:PriceSnapshot){
 if((a.tier??null)!==(b.tier??null)||(a.standard===undefined)!==(b.standard===undefined))return false
 if(a.standard&&b.standard){const s=normalizePrices(a.standard),t=normalizePrices(b.standard);if((['input','output','cacheRead','cacheWrite'] as const).some(k=>s[k]!==t[k]))return false}
 const x=normalizePrices(a.prices),y=normalizePrices(b.prices),c=normalizePrices(a.cost),d=normalizePrices(b.cost)
 return a.modelId===b.modelId&&a.version===b.version&&a.costGroup===b.costGroup&&a.maxPromptTokens===b.maxPromptTokens&&(['input','output','cacheRead','cacheWrite'] as const).every(k=>x[k]===y[k]&&c[k]===d[k])
}
export async function reserveMockBudget(input:{requestId:string;userId:string;keyId:string;checkId:string;maxInput:number;maxOutput:number;binding?:{id:string;revision:number}}){
 return db.transaction(async tx=>{
  const [user]=await tx.select().from(users).where(eq(users.id,input.userId)).for('update')
  if(!user||user.status!=='active')throw new Error('用户不可用')
  const [key]=await tx.select().from(apiKeys).where(and(eq(apiKeys.id,input.keyId),eq(apiKeys.userId,input.userId))).for('update')
  if(!key||key.status!=='active')throw new Error('密钥不可用')
  const [previous]=await tx.select().from(requestBudgets).where(eq(requestBudgets.requestId,input.requestId))
  if(previous){
   if(previous.userId!==input.userId||previous.keyId!==input.keyId||previous.checkId!==input.checkId||previous.maxInput!==input.maxInput||previous.maxOutput!==input.maxOutput||(previous.route?.bindingId??null)!==(input.binding?.id??null)||(previous.route?.revision??null)!==(input.binding?.revision??null))throw new Error('请求 ID 冲突')
   return {budget:previous,created:false}
  }
  const [charged]=await tx.select({id:usageCharges.requestId}).from(usageCharges).where(eq(usageCharges.requestId,input.requestId))
  if(charged)throw new Error('请求已经结算')
  const [check]=await tx.select().from(modelPublishChecks).where(eq(modelPublishChecks.id,input.checkId))
  const live=check?.source==='live'
  // 真实审批没有 5 分钟有效期，由路由绑定、价格版本和在售状态共同约束；模拟审批仍需未过期。
  if(!check||check.productGroup!==key.productGroup||(live?check.status!=='live_approved'||!input.binding:check.source!=='mock'||check.status!=='mock_approved'||check.expiresAt.getTime()<=Date.now()))throw new Error('模拟审批无效或已过期')
  // 真实模型在售时多个请求共享行，用共享锁避免串行化；价格变更需要排他锁，仍互斥。
  const [model]=live?await tx.select().from(models).where(eq(models.id,check.modelRowId)).for('share'):await tx.select().from(models).where(eq(models.id,check.modelRowId)).for('update')
  if(!model||model.priceVersion!==check.priceVersion||model.maxPricedPromptTokens!==check.maxPromptTokens||model.contextWindow!==check.contextWindow||model.status!==(live?'active':'disabled'))throw new Error('模型价格或状态已变化')
  let route:RouteSnapshot|undefined
  if(input.binding){
   const [binding]=live?await tx.select().from(modelRoutes).where(eq(modelRoutes.id,input.binding.id)).for('share'):await tx.select().from(modelRoutes).where(eq(modelRoutes.id,input.binding.id)).for('update')
   const [group]=await tx.select().from(productGroupSettings).where(eq(productGroupSettings.groupId,key.productGroup))
   if(!binding||binding.revision!==input.binding.revision||!group)throw new Error('路由版本已变化')
   route=assertBinding(binding,model,group,check)
   if((route.mode==='real')!==live)throw new Error('路由模式与审批来源不一致')
  }
  if(route){
   // 只限制同时进行的请求；待核对的冻结按金额占用余额，不按笔数锁密钥。
   const [counts]=await tx.select({pending:sql<number>`count(*)::int`,keyPending:sql<number>`count(*) filter (where ${requestBudgets.keyId}=${key.id})::int`}).from(requestBudgets).where(and(eq(requestBudgets.userId,input.userId),eq(requestBudgets.status,'pending')))
   if(counts.pending>=16||counts.keyPending>=8)throw new Error('并发请求达到上限')
  }
  // 按用户当前会员等级锁定这次请求的价格
  const tier=effectiveTier(user)
  const snapshot=tierSnapshot({modelId:model.modelId,version:check.priceVersion,prices:check.prices,cost:check.costs,costGroup:check.upstreamGroup,maxPromptTokens:check.maxPromptTokens},await ratesFor(model.modelId,tier,tx),tier)
  const reservedMicroCny=maxCharge(snapshot,input.maxInput,input.maxOutput)
  const [balance]=await tx.select({total:sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}),0)`}).from(creditLedger).where(eq(creditLedger.userId,input.userId))
  const [held]=await tx.select({total:sql<string>`coalesce(sum(${requestBudgets.reservedMicroCny}),0)`}).from(requestBudgets).where(and(eq(requestBudgets.userId,input.userId),inArray(requestBudgets.status,heldStates)))
  // 真实路由：可用余额（余额 − 其它在途预占）> 0 即放行，按实际用量结算，可小幅透支。
  // 在途请求仍按最大费用预占并计入「其它在途」，所以并发时最多透支约一个请求的最大费用。
  // 模拟路由保持旧规则：可用余额须覆盖本次最大费用。
  const available=BigInt(balance.total)-BigInt(held.total)
  if(route?.mode==='real'?available<=BigInt(0):available<BigInt(reservedMicroCny))throw new Error('可用余额不足')
  if(key.dailyLimitMicroCny!==null){
   const today=new Date().toISOString().slice(0,10)+'T00:00:00.000Z'
   const [spent]=await tx.select({total:sql<string>`coalesce(sum(${usageCharges.revenueMicroCny}),0)`}).from(usageCharges).where(and(eq(usageCharges.keyId,key.id),gte(usageCharges.createdAt,new Date(today))))
   const [keyHeld]=await tx.select({total:sql<string>`coalesce(sum(${requestBudgets.reservedMicroCny}),0)`}).from(requestBudgets).where(and(eq(requestBudgets.keyId,key.id),inArray(requestBudgets.status,heldStates)))
   if(BigInt(spent.total)+BigInt(keyHeld.total)+BigInt(reservedMicroCny)>BigInt(key.dailyLimitMicroCny))throw new Error('超过密钥每日限额')
  }
  const {binding:_binding,...fields}=input
  const [budget]=await tx.insert(requestBudgets).values({...fields,snapshot,route,reservedMicroCny}).returning()
  return {budget,created:true}
 })
}
/** 模拟调用结果未知不能释放；仅内部已证实未发送/无用量时才释放。detail 只用于 unknown：已有可信用量但结算失败的原因，存进 reason 供后台查看。 */
export async function finishBudget(userId:string,requestId:string,outcome:'not_dispatched'|'confirmed_no_usage'|'unknown',detail?:string){
 return db.transaction(async tx=>{
  const [user]=await tx.select({id:users.id}).from(users).where(eq(users.id,userId)).for('update')
  if(!user)throw new Error('用户不存在')
  const [b]=await tx.select().from(requestBudgets).where(and(eq(requestBudgets.requestId,requestId),eq(requestBudgets.userId,userId))).for('update')
  if(!b)throw new Error('预算不存在')
  if(b.status==='settled'||b.status==='released')return b.status
  if((b.dispatchedAt||b.status==='review')&&outcome==='not_dispatched')throw new Error('未知请求需明确对账证据')
  if(b.route&&(b.dispatchedAt||b.status==='review')&&outcome==='confirmed_no_usage')throw new Error('绑定请求必须通过人工对账审计释放')
  const status=outcome==='unknown'?'review':'released'
  await tx.update(requestBudgets).set({status,reason:outcome==='unknown'&&detail?'metered: '+detail.slice(0,200):outcome,updatedAt:new Date()}).where(eq(requestBudgets.requestId,requestId))
  return status
 })
}

/** 下一阶段统一调用入口：从服务端路由解析结果获得审批 ID，再在预算事务内锁定路由版本。 */
export async function reserveBoundMockBudget(input:{requestId:string;userId:string;keyId:string;modelId:string;protocol:RouteProtocol;maxInput:number;maxOutput:number}){
 const route=await resolveRoute(input)
 return reserveMockBudget({requestId:input.requestId,userId:input.userId,keyId:input.keyId,checkId:route.checkId,maxInput:input.maxInput,maxOutput:input.maxOutput,binding:{id:route.bindingId,revision:route.revision}})
}

/** 原子认领。提交认领后即视为可能已派发；进程崩溃也不得自动重发/释放。 */
export async function claimMockDispatch(userId:string,requestId:string){
 return db.transaction(async tx=>{
  const [user]=await tx.select().from(users).where(eq(users.id,userId)).for('update')
  if(!user||user.status!=='active')throw new Error('用户不可用')
  const [budget]=await tx.select().from(requestBudgets).where(and(eq(requestBudgets.requestId,requestId),eq(requestBudgets.userId,userId))).for('update')
  if(!budget||budget.status!=='pending'||budget.dispatchedAt||!budget.route)throw new Error('请求已派发或预算不可用')
  const route=validateRoute(budget.route)
  if(route.mode==='real'&&!liveGatewayEnabled())throw new Error('真实调用仍关闭')
  const [key]=await tx.select().from(apiKeys).where(and(eq(apiKeys.id,budget.keyId),eq(apiKeys.userId,userId))).for('update')
  if(!key||key.status!=='active'||key.productGroup!==budget.route.productGroup)throw new Error('密钥不可用')
  const lock=route.mode==='real'?'share' as const:'update' as const
  const [model]=await tx.select().from(models).where(eq(models.modelId,budget.route.modelId)).for(lock)
  const [binding]=await tx.select().from(modelRoutes).where(eq(modelRoutes.id,budget.route.bindingId)).for(lock)
  const [group]=await tx.select().from(productGroupSettings).where(eq(productGroupSettings.groupId,key.productGroup))
  const [check]=await tx.select().from(modelPublishChecks).where(eq(modelPublishChecks.id,budget.checkId))
  if(!model||!binding||!group||!check||binding.revision!==budget.route.revision)throw new Error('派发前路由已变化')
  assertBinding(binding,model,group,check)
  const [claimed]=await tx.update(requestBudgets).set({dispatchedAt:new Date(),updatedAt:new Date()}).where(eq(requestBudgets.requestId,requestId)).returning()
  return claimed
 })
}

/**
 * 3B：上游返回了完整的拒绝响应（参数错误、限流、过载等，未开始生成），可确定没有产生用量，释放预占。
 * 502/504/500 等可能在上游已执行后才失败的状态不在此列，仍转人工对账。
 */
export const NO_USAGE_STATUSES=new Set([400,401,403,404,409,413,415,422,429,503,529])
export async function releaseRejected(userId:string,requestId:string,httpStatus:number,note=''){
 if(!NO_USAGE_STATUSES.has(httpStatus))throw new Error('该状态不能确定未产生用量')
 return releaseDispatched(userId,requestId,'upstream_http_'+httpStatus+(note?': '+note.slice(0,200):''))
}
/** 已认领派发、但请求内容确定没有发到上游（连接阶段失败）：没有费用，当场释放。 */
export const releaseNotSent=(userId:string,requestId:string,detail:string)=>releaseDispatched(userId,requestId,'not_sent: '+detail.slice(0,200))
async function releaseDispatched(userId:string,requestId:string,reason:string){
 return db.transaction(async tx=>{
  const [user]=await tx.select({id:users.id}).from(users).where(eq(users.id,userId)).for('update')
  if(!user)throw new Error('用户不存在')
  const [b]=await tx.select().from(requestBudgets).where(and(eq(requestBudgets.requestId,requestId),eq(requestBudgets.userId,userId))).for('update')
  if(!b||b.status!=='pending'||!b.dispatchedAt)throw new Error('预算状态不允许释放')
  await tx.update(requestBudgets).set({status:'released',reason,updatedAt:new Date()}).where(eq(requestBudgets.requestId,requestId))
  return 'released' as const
 })
}
