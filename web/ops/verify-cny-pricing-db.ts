import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db } from '../lib/db'
import { models, users, apiKeys, creditLedger, usageDaily, usageCharges, modelPriceHistory } from '../lib/db/schema'
import { appendLedger, getBalanceMicroCny } from '../lib/credits'
import { saveCnyDraft } from '../lib/pricing/cny-store'
import { recordCnyUsage } from '../lib/gateway/meter'
const prices = { input:'11', output:'55', cacheRead:'1.1', cacheWrite:'13.75' }
async function main() {
 const id=randomUUID()
 const [model]=await db.insert(models).values({modelId:id, upstreamId:id, productGroup:'fixture',displayName:'fixture',listInput:0,listOutput:0,listCacheRead:0,listCacheWrite:0,upstreamCny:{},status:'disabled'}).returning()
 const [user]=await db.insert(users).values({email:id+'@test.local'}).returning()
 const [key]=await db.insert(apiKeys).values({userId:user.id,name:'fixture',keyHash:id,productGroup:'fixture'}).returning()
 try {
   const draft={modelRowId:model.id,expectedVersion:0,prices,maxPromptTokens:10000,changedBy:'fixture'}
   assert.equal(await saveCnyDraft(draft),1)
   await assert.rejects(()=>saveCnyDraft(draft),/版本/)
   const snapshot={modelId:id,version:1,prices,costGroup:'fixture',cost:{input:'6',output:'30',cacheRead:'0.6',cacheWrite:'7.5'},maxPromptTokens:10000}
   assert.equal(await saveCnyDraft({...draft,expectedVersion:1,prices:{...prices,input:'22'}}),2)
   const history=await db.select().from(modelPriceHistory).where(eq(modelPriceHistory.modelRowId,model.id))
   assert.equal(history.length,2)
   await appendLedger({userId:user.id,deltaMicroCny:1000000,type:'adjustment'})
   const ctx={requestId:randomUUID(),userId:user.id,keyId:key.id,requestedModel:id,snapshot}
   const usage={input:1000,output:200,cacheRead:500,cacheWrite:100}
   await assert.rejects(()=>recordCnyUsage({...ctx,requestId:randomUUID(),snapshot:{...snapshot,prices:{...prices,input:'1'}}},usage),/快照/)
   await assert.rejects(()=>recordCnyUsage({...ctx,requestId:randomUUID(),snapshot:{...snapshot,version:99}},usage),/历史/)
   const results=await Promise.all(Array.from({length:8},()=>recordCnyUsage(ctx,usage)))
   assert.equal(results.filter(r=>r.applied).length,1)
   assert.equal(await getBalanceMicroCny(user.id),976075)
   const [daily]=await db.select().from(usageDaily).where(eq(usageDaily.userId,user.id))
   assert.equal(daily.requests,1)
   assert.equal(daily.revenueMicroCny,23925)
   assert.equal(daily.costMicroCny,13050)
   await assert.rejects(()=>recordCnyUsage({...ctx,requestId:randomUUID()},{...usage,output:1000000}),/余额不足/)
   console.log('价格版本、旧价快照、并发幂等及真实 CNY 入账测试通过')
 } finally {
   await db.delete(usageCharges).where(eq(usageCharges.userId,user.id))
   await db.delete(usageDaily).where(eq(usageDaily.userId,user.id))
   await db.delete(creditLedger).where(eq(creditLedger.userId,user.id))
   await db.delete(apiKeys).where(eq(apiKeys.userId,user.id))
   await db.delete(users).where(eq(users.id,user.id))
   await db.delete(modelPriceHistory).where(eq(modelPriceHistory.modelRowId,model.id))
   await db.delete(models).where(eq(models.id,model.id))
 }
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
