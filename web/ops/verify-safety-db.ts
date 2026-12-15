import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { eq,inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import { models,users,apiKeys,productGroupSettings,modelPriceHistory,modelPublishChecks,modelRoutes,modelRouteHistory,requestBudgets,creditLedger,usageCharges,usageDaily } from '../lib/db/schema'
import { saveCnyDraft } from '../lib/pricing/cny-store'
import { checkModel,approveMockCheck } from '../lib/pricing/publish-store'
import { saveRoute,approveMockRoute } from '../lib/gateway/route-store'
import { reserveBoundMockBudget,claimMockDispatch,finishBudget } from '../lib/gateway/budget'
import { appendLedger,getBalanceMicroCny } from '../lib/credits'
import { generateKey } from '../lib/keys'
import { reconcileMockRequest,moveStaleMockToReview,listReviewQueue } from '../lib/gateway/reconcile'
import { checkRate,bucketKey,pruneRateBuckets } from '../lib/rate-limit'
import { budgetReviews,rateBuckets } from '../lib/db/schema'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { RouteProtocol } from '../lib/gateway/route-types'
const suffix=randomUUID(),modelId='fixture-'+suffix
const configs=(['openai','anthropic'] as const).map((protocol,i)=>({protocol,group:'group-'+i+'-'+suffix,upstreamGroup:'upstream-'+i,alias:'alias-'+i+'-'+suffix,channelId:i+1,generated:generateKey()}))
const prices={input:'11',output:'55',cacheRead:'1.1',cacheWrite:'13.75'},costs={input:'6',output:'30',cacheRead:'0.6',cacheWrite:'7.5'}
const upstream=createServer((req,res)=>{
 if(req.method!=='GET'){res.statusCode=405;res.end();return}
 const items=configs.map(c=>({id:c.channelId,name:'mock',status:1,group:c.upstreamGroup,models:c.alias,test_model:c.alias,test_time:Math.floor(Date.now()/1000),response_time:20}))
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify({success:true,data:{items,total:items.length}}))
})
async function main(){
 const rateKey='safety-'+suffix,hashed=bucketKey(rateKey,60)
 try{
  const run=promisify(execFile)
  const results=await Promise.all(Array.from({length:3},()=>run(process.execPath,['--import','tsx',process.argv[1],'--worker',rateKey])))
  assert.equal(results.reduce((n,r)=>n+Number(r.stdout.trim()),0),10)
  assert.equal((await db.select().from(rateBuckets).where(eq(rateBuckets.key,hashed)))[0].count,18)
  await db.update(rateBuckets).set({expiresAt:new Date(Date.now()-1000)}).where(eq(rateBuckets.key,hashed))
  assert.deepEqual(await checkRate(rateKey,10,60),{ok:true,remaining:9})
  await db.update(rateBuckets).set({expiresAt:new Date(Date.now()-172800000)}).where(eq(rateBuckets.key,hashed))
  await pruneRateBuckets()
  assert.equal((await db.select().from(rateBuckets).where(eq(rateBuckets.key,hashed))).length,0)
 }finally{await db.delete(rateBuckets).where(eq(rateBuckets.key,hashed))}
 await new Promise<void>((resolve,reject)=>{upstream.once('error',reject);upstream.listen(55440,'127.0.0.1',resolve)})
 process.env.YUNMENG_DEV_CHANNEL_CATALOG_URL='http://127.0.0.1:55440/'
 const [admin]=await db.insert(users).values({email:'admin-'+suffix+'@test.local',role:'admin'}).returning()
 const [user]=await db.insert(users).values({email:suffix+'@test.local'}).returning()
 const [model]=await db.insert(models).values({modelId,upstreamId:modelId,displayName:modelId,productGroup:'unassigned',listInput:0,listOutput:0,listCacheRead:0,listCacheWrite:0,upstreamCny:{}}).returning()
 const keyIds:string[]=[]
 try{
  await saveCnyDraft({modelRowId:model.id,expectedVersion:0,prices,maxPromptTokens:10000,changedBy:user.id})
  for(const c of configs){
   await db.insert(productGroupSettings).values({groupId:c.group,ratio:1,status:'pending',protocol:c.protocol})
   const [key]=await db.insert(apiKeys).values({userId:user.id,name:c.protocol,keyHash:c.generated.hash,productGroup:c.group}).returning();keyIds.push(key.id)
   const {check}=await checkModel({modelRowId:model.id,expectedVersion:1,productGroup:c.group,upstreamModel:c.alias,upstreamGroup:c.upstreamGroup,channelId:c.channelId,costs,evidence:'mock nonstream costs',actorId:user.id})
   await approveMockCheck(check.id,user.id)
   const draft=await saveRoute({modelRowId:model.id,productGroup:c.group,expectedRevision:0,expectedPriceVersion:1,actorId:user.id,config:{mode:'mock',provider:'local-mock',origin:'http://127.0.0.1:55440',upstreamGroup:c.upstreamGroup,upstreamModel:c.alias,channelId:c.channelId,protocol:c.protocol,authStyle:'bearer',credentialRef:null,costs,evidence:'mock nonstream costs'}})
   await approveMockRoute({id:draft.id,revision:draft.revision,checkId:check.id,actorId:user.id})
  }
  await appendLedger({userId:user.id,deltaMicroCny:5000000,type:'adjustment'})
  const args={userId:user.id,keyId:keyIds[0],modelId,protocol:'openai' as const,maxInput:1000,maxOutput:100}
  const all=await Promise.allSettled(Array.from({length:12},()=>reserveBoundMockBudget({...args,requestId:randomUUID()})))
  const accepted=all.flatMap(r=>r.status==='fulfilled'?[r.value.budget]:[])
  assert.equal(accepted.length,8)
  for(const b of accepted)await finishBudget(user.id,b.requestId,'not_dispatched')
  const make=async()=>{
   const {budget}=await reserveBoundMockBudget({...args,requestId:randomUUID()})
   await claimMockDispatch(user.id,budget.requestId)
   await finishBudget(user.id,budget.requestId,'unknown')
   return budget.requestId
  }
  const id=await make(),proof={actorId:admin.id,evidence:'fixture-proof-12345'}
  await assert.rejects(()=>reconcileMockRequest(id,proof,{kind:'release'}),/两分钟/)
  await assert.rejects(()=>finishBudget(user.id,id,'confirmed_no_usage'),/审计/)
  await db.update(requestBudgets).set({updatedAt:new Date(Date.now()-180000),dispatchedAt:new Date(Date.now()-180000)}).where(eq(requestBudgets.requestId,id))
  await assert.rejects(()=>reconcileMockRequest(id,{...proof,actorId:user.id},{kind:'release'}),/未授权/)
  await assert.rejects(()=>reconcileMockRequest(id,{...proof,evidence:'bad'},{kind:'release'}),/凭证/)
  const race=await Promise.allSettled([reconcileMockRequest(id,proof,{kind:'release'}),reconcileMockRequest(id,proof,{kind:'release'})])
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
  assert.equal((await db.select().from(budgetReviews).where(eq(budgetReviews.requestId,id))).length,1)
  assert.equal(await getBalanceMicroCny(user.id),5000000)
  const next=await make()
  await db.update(requestBudgets).set({updatedAt:new Date(Date.now()-180000),dispatchedAt:new Date(Date.now()-180000)}).where(eq(requestBudgets.requestId,next))
  await assert.rejects(()=>reconcileMockRequest(next,proof,{kind:'settle',usage:{input:1001,output:0,cacheRead:0,cacheWrite:0}}))
  assert.equal((await db.select().from(budgetReviews).where(eq(budgetReviews.requestId,next))).length,0)
  const usage={input:100,output:10,cacheRead:0,cacheWrite:0}
  const settled=await Promise.allSettled([reconcileMockRequest(next,proof,{kind:'settle',usage}),reconcileMockRequest(next,proof,{kind:'settle',usage})])
  assert.equal(settled.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(await getBalanceMicroCny(user.id),4998350)
  assert.equal((await db.select().from(usageCharges).where(eq(usageCharges.userId,user.id))).length,1)
  const [audit]=await db.select().from(budgetReviews).where(eq(budgetReviews.requestId,next))
  assert.equal(audit.actualMicroCny,1650);assert.equal(audit.actorId,admin.id)
  const stale=await reserveBoundMockBudget({...args,requestId:randomUUID()})
  await db.update(requestBudgets).set({updatedAt:new Date(Date.now()-180000),dispatchedAt:new Date(Date.now()-180000)}).where(eq(requestBudgets.requestId,stale.budget.requestId))
  assert.ok((await listReviewQueue()).some(r=>r.requestId===stale.budget.requestId))
  await moveStaleMockToReview(stale.budget.requestId,admin.id)
  assert.equal((await db.select().from(requestBudgets).where(eq(requestBudgets.requestId,stale.budget.requestId)))[0].status,'review')
  assert.equal(await getBalanceMicroCny(user.id),4998350)
  console.log('2F shared process rate, concurrency cap, stale holds, admin evidence and atomic review passed')
 }finally{
  await db.delete(budgetReviews).where(eq(budgetReviews.userId,user.id))
  await db.delete(requestBudgets).where(eq(requestBudgets.userId,user.id))
  await db.delete(usageCharges).where(eq(usageCharges.userId,user.id));await db.delete(usageDaily).where(eq(usageDaily.userId,user.id));await db.delete(creditLedger).where(eq(creditLedger.userId,user.id));await db.delete(apiKeys).where(eq(apiKeys.userId,user.id))
  const bindings=await db.select().from(modelRoutes).where(eq(modelRoutes.modelRowId,model.id))
  if(bindings.length)await db.delete(modelRouteHistory).where(inArray(modelRouteHistory.bindingId,bindings.map(b=>b.id)))
  await db.delete(modelRoutes).where(eq(modelRoutes.modelRowId,model.id));await db.delete(modelPublishChecks).where(eq(modelPublishChecks.modelRowId,model.id));await db.delete(modelPriceHistory).where(eq(modelPriceHistory.modelRowId,model.id));await db.delete(models).where(eq(models.id,model.id))
  await db.delete(productGroupSettings).where(inArray(productGroupSettings.groupId,configs.map(c=>c.group)));await db.delete(users).where(eq(users.id,user.id))
  await db.delete(users).where(eq(users.id,admin.id));upstream.close()
 }
}
async function worker(){const k=process.argv[3];const results=await Promise.all(Array.from({length:6},()=>checkRate(k,10,60)));console.log(results.filter(r=>r.ok).length)}
(process.argv[2]==='--worker'?worker():main()).then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
