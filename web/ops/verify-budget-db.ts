import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db } from '../lib/db'
import { users,apiKeys,models,modelPriceHistory,modelPublishChecks,productGroupSettings,requestBudgets,usageCharges,usageDaily,creditLedger,unitModels,unitCharges } from '../lib/db/schema'
import { saveCnyDraft } from '../lib/pricing/cny-store'
import { appendLedger,getBalanceMicroCny } from '../lib/credits'
import { reserveMockBudget,finishBudget } from '../lib/gateway/budget'
import { recordCnyUsage } from '../lib/gateway/meter'
import { holdUnits,refundUnits,settleUnits } from '../lib/billing/unit'
import { maxCharge } from '../lib/gateway/budget-math'
async function main(){
 const id=randomUUID(),group='fixture-'+id
 const prices={input:'11',output:'55',cacheRead:'1.1',cacheWrite:'13.75'},cost={input:'6',output:'30',cacheRead:'0.6',cacheWrite:'7.5'}
 const [user]=await db.insert(users).values({email:id+'@test.local'}).returning()
 const [key]=await db.insert(apiKeys).values({userId:user.id,name:'fixture',keyHash:id,productGroup:group}).returning()
 await db.insert(productGroupSettings).values({groupId:group,ratio:1,status:'pending'})
 const [model]=await db.insert(models).values({modelId:id,upstreamId:id,displayName:id,productGroup:'unassigned',listInput:0,listOutput:0,listCacheRead:0,listCacheWrite:0,upstreamCny:{}}).returning()
 try{
  await saveCnyDraft({modelRowId:model.id,expectedVersion:0,prices,maxPromptTokens:10000,changedBy:'fixture'})
  const [check]=await db.insert(modelPublishChecks).values({modelRowId:model.id,priceVersion:1,productGroup:group,upstreamModel:id,upstreamGroup:'mock',channelId:1,costs:cost,prices,maxPromptTokens:10000,contextWindow:model.contextWindow,evidence:'mock fixture',actorId:user.id,status:'mock_approved',expiresAt:new Date(Date.now()+60000),approvedAt:new Date()}).returning()
  await appendLedger({userId:user.id,deltaMicroCny:100000,type:'adjustment'})
  const base={userId:user.id,keyId:key.id,checkId:check.id,maxInput:2000,maxOutput:1000}
  const args=[{...base,requestId:randomUUID()},{...base,requestId:randomUUID()}]
  const all=await Promise.allSettled(args.map(a=>reserveMockBudget(a)))
  assert.equal(all.filter(r=>r.status==='fulfilled').length,1)
  const a=args[all.findIndex(r=>r.status==='fulfilled')]
  const {budget,created}=await reserveMockBudget(a);assert.equal(created,false)
  assert.equal(budget.reservedMicroCny,82500);assert.equal(maxCharge(budget.snapshot,2000,1000),82500)
  assert.equal(await getBalanceMicroCny(user.id),100000)
  await assert.rejects(()=>appendLedger({userId:user.id,deltaMicroCny:-20000,type:'adjustment'}),/余额不足/)
  assert.equal(await finishBudget(user.id,a.requestId,'unknown'),'review')
  await assert.rejects(()=>reserveMockBudget({...base,requestId:randomUUID()}),/余额不足/)
  await assert.rejects(()=>finishBudget(user.id,a.requestId,'not_dispatched'),/对账/)
  const ctx={requestId:a.requestId,userId:user.id,keyId:key.id,requestedModel:id,snapshot:budget.snapshot,requireBudget:true}
  const use={input:1000,output:200,cacheRead:500,cacheWrite:100}
  await assert.rejects(()=>recordCnyUsage(ctx,{...use,output:1001}),/超过预占/)
  const settlements=await Promise.all([recordCnyUsage(ctx,use),recordCnyUsage(ctx,use)])
  assert.equal(settlements.filter(x=>x.applied).length,1)
  assert.equal(await getBalanceMicroCny(user.id),76075)
  const [settled]=await db.select().from(requestBudgets).where(eq(requestBudgets.requestId,a.requestId))
  assert.equal(settled.status,'settled');assert.equal(settled.actualMicroCny,23925)
  const b=await reserveMockBudget({...base,maxOutput:500,requestId:randomUUID()})
  assert.equal(b.budget.reservedMicroCny,55000)
  assert.equal(await finishBudget(user.id,b.budget.requestId,'confirmed_no_usage'),'released')
  assert.equal(await finishBudget(user.id,b.budget.requestId,'confirmed_no_usage'),'released')
  assert.equal(await getBalanceMicroCny(user.id),76075)
  await db.update(apiKeys).set({dailyLimitMicroCny:25000}).where(eq(apiKeys.id,key.id))
  await assert.rejects(()=>reserveMockBudget({...base,maxOutput:500,requestId:randomUUID()}),/每日限额/)
  // 同一 Key 的文本与图片预算共享每日额度，避免跨接口绕过。
  await appendLedger({userId:user.id,deltaMicroCny:100000,type:'adjustment'})
  await db.update(apiKeys).set({dailyLimitMicroCny:100000}).where(eq(apiKeys.id,key.id))
  await db.insert(unitModels).values({modelId:id+'-image',kind:'image',unit:'image',prices:{standard:'0.025'},costs:{standard:'0.01'},actorId:user.id,status:'live',version:1})
  const unit={userId:user.id,keyId:key.id,modelId:id+'-image',version:1,variant:'standard',units:1}
  const first=randomUUID()
  await holdUnits({...unit,requestId:first})
  await assert.rejects(()=>reserveMockBudget({...base,maxOutput:500,requestId:randomUUID()}),/每日限额/)
  await refundUnits(first,'fixture confirmed no usage')
  const heldText=await reserveMockBudget({...base,maxOutput:500,requestId:randomUUID()})
  await assert.rejects(()=>holdUnits({...unit,requestId:randomUUID()}),/每日限额/)
  await finishBudget(user.id,heldText.budget.requestId,'not_dispatched')
  const second=randomUUID();await holdUnits({...unit,requestId:second})
  await settleUnits(second,1)
  await assert.rejects(()=>reserveMockBudget({...base,maxOutput:500,requestId:randomUUID()}),/每日限额/)
  console.log('跨文本和图片接口统一日限额通过')
  console.log('预算并发、余额隔离、未知结果保留、超额拒绝、结算幂等、释放和日限额通过')
 }finally{
  await db.delete(unitCharges).where(eq(unitCharges.userId,user.id))
  await db.delete(unitModels).where(eq(unitModels.modelId,id+'-image'))
  await db.delete(requestBudgets).where(eq(requestBudgets.userId,user.id))
  await db.delete(usageCharges).where(eq(usageCharges.userId,user.id))
  await db.delete(usageDaily).where(eq(usageDaily.userId,user.id))
  await db.delete(creditLedger).where(eq(creditLedger.userId,user.id))
  await db.delete(apiKeys).where(eq(apiKeys.userId,user.id))
  await db.delete(users).where(eq(users.id,user.id))
  await db.delete(modelPublishChecks).where(eq(modelPublishChecks.modelRowId,model.id))
  await db.delete(modelPriceHistory).where(eq(modelPriceHistory.modelRowId,model.id))
  await db.delete(models).where(eq(models.id,model.id))
  await db.delete(productGroupSettings).where(eq(productGroupSettings.groupId,group))
 }
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
