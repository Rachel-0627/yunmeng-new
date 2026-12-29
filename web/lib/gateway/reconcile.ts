import { and,eq,desc,or,lt,sql } from 'drizzle-orm'
import { db } from '../db'
import { requestBudgets,budgetReviews,users,usageCharges } from '../db/schema'
import { assertReviewable,assertStalePending,reviewReadyAt,validateReviewProof,REVIEW_WAIT_MS,REAL_STALE_PENDING_MS,type ReviewProof } from './review-policy'
import { recordCnyUsage } from './meter'
import type { Usage } from '../pricing/cny'
/** 人工裁决待对账请求（模拟或真实线路）：按核实用量结算，或确认零用量后释放冻结。均写入 budget_reviews 审计。 */
export async function reconcileRequest(requestId:string,proof:ReviewProof,decision:{kind:'release'}|{kind:'settle';usage:Usage}){
 validateReviewProof(proof)
 const [b]=await db.select().from(requestBudgets).where(eq(requestBudgets.requestId,requestId))
 if(!b)throw new Error('预算不存在')
 if(decision.kind==='settle')return recordCnyUsage({requestId,userId:b.userId,keyId:b.keyId,requestedModel:b.snapshot.modelId,snapshot:b.snapshot,requireBudget:true,reconciliation:proof},decision.usage)
 return db.transaction(async tx=>{
  const [user]=await tx.select({id:users.id}).from(users).where(eq(users.id,b.userId)).for('update')
  if(!user)throw new Error('用户不存在')
  const [actor]=await tx.select({id:users.id}).from(users).where(and(eq(users.id,proof.actorId),eq(users.role,'admin'),eq(users.status,'active')))
  if(!actor)throw new Error('未授权')
  const [row]=await tx.select().from(requestBudgets).where(eq(requestBudgets.requestId,requestId)).for('update')
  if(!row)throw new Error('预算不存在')
  assertReviewable(row)
  if((await tx.select({id:usageCharges.requestId}).from(usageCharges).where(eq(usageCharges.requestId,requestId))).length)throw new Error('请求已结算')
  await tx.insert(budgetReviews).values({requestId,actorId:proof.actorId,userId:row.userId,decision:'release',evidence:proof.evidence,actualMicroCny:0})
  await tx.update(requestBudgets).set({status:'released',reason:'manual_verified_no_usage',actualMicroCny:0,updatedAt:new Date()}).where(eq(requestBudgets.requestId,requestId))
  return {released:true}
 })
}
/** 崩溃留下的超时 pending 只转 review，不自动解冻；无后台定时任务。 */
export async function moveStaleToReview(requestId:string,actorId:string){
 const [initial]=await db.select().from(requestBudgets).where(eq(requestBudgets.requestId,requestId))
 if(!initial)throw new Error('预算不存在')
 return db.transaction(async tx=>{
  const [user]=await tx.select({id:users.id}).from(users).where(eq(users.id,initial.userId)).for('update')
  const [actor]=await tx.select({id:users.id}).from(users).where(and(eq(users.id,actorId),eq(users.role,'admin'),eq(users.status,'active')))
  if(!user||!actor)throw new Error('未授权')
  const [row]=await tx.select().from(requestBudgets).where(eq(requestBudgets.requestId,requestId)).for('update')
  if(!row)throw new Error('请求未超时或不可转待对账')
  assertStalePending(row)
  await tx.update(requestBudgets).set({status:'review',reason:'manual_stale_review',updatedAt:new Date()}).where(eq(requestBudgets.requestId,requestId))
 })
}
/** 哪些请求需要人工处理：已转对账的，和超时还没结束的。 */
export const reviewQueue=(now=Date.now())=>or(
 and(eq(requestBudgets.status,'review'),sql`${requestBudgets.route}->>'mode' in ('mock','real')`),
 and(eq(requestBudgets.status,'pending'),sql`${requestBudgets.route}->>'mode' = 'mock'`,lt(requestBudgets.updatedAt,new Date(now-REVIEW_WAIT_MS))),
 and(eq(requestBudgets.status,'pending'),sql`${requestBudgets.route}->>'mode' = 'real'`,lt(requestBudgets.updatedAt,new Date(now-REAL_STALE_PENDING_MS))))
/** 待人工处理的请求，附带是谁的、是否已过等待期（ready）。 */
export async function listReviewQueue(){
 const now=Date.now()
 const rows=await db.select({requestId:requestBudgets.requestId,model:sql<string>`${requestBudgets.snapshot}->>'modelId'`,userId:requestBudgets.userId,user:{id:users.id,email:users.email,username:users.username,memberNo:users.memberNo},reserved:requestBudgets.reservedMicroCny,status:requestBudgets.status,mode:sql<string>`${requestBudgets.route}->>'mode'`,reason:requestBudgets.reason,updatedAt:requestBudgets.updatedAt,dispatchedAt:requestBudgets.dispatchedAt}).from(requestBudgets).innerJoin(users,eq(users.id,requestBudgets.userId)).where(reviewQueue(now)).orderBy(desc(requestBudgets.updatedAt)).limit(100)
 return rows.map(r=>({...r,ready:now>=reviewReadyAt({status:r.status,updatedAt:r.updatedAt,route:{mode:r.mode}})}))
}
