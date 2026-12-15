import { and,eq,desc } from 'drizzle-orm'
import { db } from '../db'
import { requestBudgets,budgetReviews,users,usageCharges } from '../db/schema'
import { assertReviewable,validateReviewProof,type ReviewProof } from './review-policy'
import { recordCnyUsage } from './meter'
import type { Usage } from '../pricing/cny'
export async function reconcileMockRequest(requestId:string,proof:ReviewProof,decision:{kind:'release'}|{kind:'settle';usage:Usage}){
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
export async function listReviewQueue(){
 return db.select({requestId:requestBudgets.requestId,model:requestBudgets.snapshot,userId:requestBudgets.userId,reserved:requestBudgets.reservedMicroCny,status:requestBudgets.status,updatedAt:requestBudgets.updatedAt,dispatchedAt:requestBudgets.dispatchedAt}).from(requestBudgets).where(eq(requestBudgets.status,'review')).orderBy(desc(requestBudgets.updatedAt)).limit(100)
}
