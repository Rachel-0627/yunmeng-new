import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db } from '../lib/db'
import { models,productGroupSettings,modelPriceHistory,modelPublishChecks } from '../lib/db/schema'
import { saveCnyDraft } from '../lib/pricing/cny-store'
import { checkModel,approveMockCheck } from '../lib/pricing/publish-store'
import { readDevChannels } from '../lib/newapi/model-availability'
const id=randomUUID(),actor=randomUUID(),group='fixture-'+id
let enabled=true
const server=createServer((req,res)=>{
 assert.equal(req.method,'GET');assert.equal(new URL(req.url!,'http://localhost').pathname,'/api/channel/')
 res.setHeader('Content-Type','application/json')
 res.end(JSON.stringify({success:true,data:{total:1,items:[{id:8,name:'mock',status:enabled?1:2,group:'fixture-upstream',models:id,test_model:id,test_time:Math.floor(Date.now()/1000),response_time:40}]}}))
})
async function main(){
 await new Promise<void>(resolve=>server.listen(55440,'127.0.0.1',resolve))
 process.env.YUNMENG_DEV_CHANNEL_CATALOG_URL='http://127.0.0.1:55440/'
 await db.insert(productGroupSettings).values({groupId:group,ratio:1,status:'pending'})
 const [row]=await db.insert(models).values({modelId:id,upstreamId:id,productGroup:'unassigned',displayName:id,listInput:0,listOutput:0,listCacheRead:0,listCacheWrite:0,upstreamCny:{}}).returning()
 const prices={input:'11',output:'55',cacheRead:'1.1',cacheWrite:null},costs={input:'6',output:'30',cacheRead:'0.6',cacheWrite:null}
 try{
  await saveCnyDraft({modelRowId:row.id,expectedVersion:0,prices,maxPromptTokens:10000,changedBy:actor})
  const args={modelRowId:row.id,expectedVersion:1,productGroup:group,upstreamModel:id,upstreamGroup:'fixture-upstream',channelId:8,costs,evidence:'mock fixture CNY cost',actorId:actor}
  const first=await checkModel(args)
  await assert.rejects(()=>approveMockCheck(first.check.id,'other'),/预检/)
  enabled=false;await assert.rejects(()=>approveMockCheck(first.check.id,actor),/没有启用/)
  enabled=true;assert.equal((await approveMockCheck(first.check.id,actor)).status,'mock_approved')
  await assert.rejects(()=>approveMockCheck(first.check.id,actor),/预检/)
  const stale=await checkModel(args)
  await saveCnyDraft({modelRowId:row.id,expectedVersion:1,prices:{...prices,input:'22'},maxPromptTokens:10000,changedBy:actor})
  await assert.rejects(()=>approveMockCheck(stale.check.id,actor),/版本/)
  const [after]=await db.select().from(models).where(eq(models.id,row.id));assert.equal(after.status,'disabled')
  process.env.YUNMENG_DEV_CHANNEL_CATALOG_URL='https://prod.example/'
  await assert.rejects(()=>readDevChannels(),/仅允许/)
  console.log('模拟 HTTP 渠道、审批权限、状态变化、版本过期与真实上架隔离通过')
 }finally{
  await db.delete(modelPublishChecks).where(eq(modelPublishChecks.modelRowId,row.id))
  await db.delete(modelPriceHistory).where(eq(modelPriceHistory.modelRowId,row.id))
  await db.delete(models).where(eq(models.id,row.id))
  await db.delete(productGroupSettings).where(eq(productGroupSettings.groupId,group))
  server.close()
 }
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
