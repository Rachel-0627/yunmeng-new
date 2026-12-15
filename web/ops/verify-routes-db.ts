import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { eq } from 'drizzle-orm'
import { db } from '../lib/db'
import { models,users,apiKeys,productGroupSettings,modelPriceHistory,modelPublishChecks,modelRoutes,modelRouteHistory,requestBudgets,creditLedger } from '../lib/db/schema'
import { saveCnyDraft } from '../lib/pricing/cny-store'
import { checkModel,approveMockCheck } from '../lib/pricing/publish-store'
import { saveRoute,approveMockRoute,resolveMockRoute } from '../lib/gateway/route-store'
import { validateRoute,routePath,type RouteConfig } from '../lib/gateway/route-types'
import { reserveBoundMockBudget,reserveMockBudget,finishBudget } from '../lib/gateway/budget'
import { appendLedger,getBalanceMicroCny } from '../lib/credits'
const suffix=randomUUID(),id='gpt-route-'+suffix,alias='upstream-'+suffix,group='route-'+suffix,otherGroup='other-'+suffix
const prices={input:'11',output:'55',cacheRead:'1.1',cacheWrite:'13.75'}
const costs={input:'6',output:'30',cacheRead:'0.6',cacheWrite:'7.5'}
const config:RouteConfig={mode:'mock',provider:'local-mock',origin:'http://127.0.0.1:55440',upstreamGroup:'test-group',upstreamModel:alias,channelId:8,protocol:'openai',authStyle:'bearer',credentialRef:null,costs,evidence:'mock cost fixture'}
let enabled=true,extra=false,calls=0
const server=createServer((req,res)=>{
 calls++
 assert.equal(req.method,'GET');assert.equal(new URL(req.url!,'http://localhost').pathname,'/api/channel/')
 const item={id:8,name:'mock',status:enabled?1:2,group:'test-group',models:alias,test_model:alias,test_time:Math.floor(Date.now()/1000),response_time:30}
 const items=extra?[item,{...item,id:9}]:[item]
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify({success:true,data:{items,total:items.length}}))
})
async function main(){
 assert.equal(routePath('openai'),'/v1/chat/completions');assert.equal(routePath('anthropic'),'/v1/messages')
 assert.throws(()=>validateRoute({...config,origin:'http://127.0.0.1:9999'}),/模拟/)
 assert.throws(()=>validateRoute({...config,origin:'http://user:secret@127.0.0.1:55440'}),/凭据/)
 assert.throws(()=>validateRoute({...config,credentialRef:'YUNMENG_ROUTE_KEY_X'}),/模拟/)
 assert.throws(()=>validateRoute({...config,mode:'real',origin:'https://127.0.0.1',credentialRef:'YUNMENG_ROUTE_KEY_X'}),/HTTPS/)
 assert.throws(()=>validateRoute({...config,mode:'real',origin:'https://example.com',credentialRef:'sk-test-plaintext'}),/环境变量/)
 assert.throws(()=>validateRoute({...config,upstreamGroup:'a,b'}),/单一/)
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(55440,'127.0.0.1',resolve)})
 process.env.YUNMENG_DEV_CHANNEL_CATALOG_URL='http://127.0.0.1:55440/'
 const [user]=await db.insert(users).values({email:suffix+'@test.local'}).returning()
 await db.insert(productGroupSettings).values([{groupId:group,ratio:1,status:'pending',protocol:'openai'},{groupId:otherGroup,ratio:1,status:'pending',protocol:'openai'}])
 const [model]=await db.insert(models).values({modelId:id,upstreamId:id,displayName:id,productGroup:'unassigned',listInput:0,listOutput:0,listCacheRead:0,listCacheWrite:0,upstreamCny:{}}).returning()
 const [key,other]=await db.insert(apiKeys).values([{userId:user.id,name:'route',keyHash:suffix,productGroup:group},{userId:user.id,name:'other',keyHash:suffix+'-other',productGroup:otherGroup}]).returning()
 try{
  await saveCnyDraft({modelRowId:model.id,expectedVersion:0,prices,maxPromptTokens:10000,changedBy:user.id})
  const base={modelRowId:model.id,productGroup:group,expectedRevision:0,expectedPriceVersion:1,actorId:user.id}
  const args={userId:user.id,keyId:key.id,modelId:id,protocol:'openai' as const}
  const {check}=await checkModel({modelRowId:model.id,expectedVersion:1,productGroup:group,upstreamModel:alias,upstreamGroup:'test-group',channelId:8,costs,evidence:'mock cost fixture',actorId:user.id})
  await approveMockCheck(check.id,user.id)
  const before=calls
  const draft=await saveRoute({...base,config:{...config,mode:'real',provider:'fixture-provider',origin:'https://example.com',credentialRef:'YUNMENG_ROUTE_KEY_FIXTURE'}})
  assert.equal(draft.status,'draft');assert.equal(calls,before)
  await assert.rejects(()=>resolveMockRoute(args),/未配置/)
  await assert.rejects(()=>approveMockRoute({id:draft.id,revision:1,checkId:check.id,actorId:user.id}),/模拟草稿/)
  const wrong=await saveRoute({...base,expectedRevision:1,config:{...config,costs:{...costs,input:'5'}}})
  await assert.rejects(()=>approveMockRoute({id:wrong.id,revision:2,checkId:check.id,actorId:user.id}),/不一致/)
  const right=await saveRoute({...base,expectedRevision:2,config})
  await assert.rejects(()=>saveRoute({...base,expectedRevision:2,config}),/版本/)
  await assert.rejects(()=>approveMockRoute({id:right.id,revision:3,checkId:check.id,actorId:'other'}),/无权/)
  const ready=await approveMockRoute({id:right.id,revision:3,checkId:check.id,actorId:user.id})
  assert.equal(ready.revision,4)
  const route=await resolveMockRoute(args);assert.equal(route.upstreamModel,alias);assert.equal(route.modelId,id);assert.equal(route.revision,4)
  await assert.rejects(()=>resolveMockRoute({...args,keyId:other.id}),/未配置/)
  await assert.rejects(()=>resolveMockRoute({...args,protocol:'anthropic'}),/协议/)
  enabled=false;await assert.rejects(()=>resolveMockRoute(args),/没有启用/);enabled=true
  extra=true;await assert.rejects(()=>resolveMockRoute(args),/多个/);extra=false
  await appendLedger({userId:user.id,deltaMicroCny:1000000,type:'adjustment'})
  const requestId=randomUUID()
  const {budget}=await reserveBoundMockBudget({...args,requestId,maxInput:2000,maxOutput:1000})
  assert.equal(budget.route?.bindingId,ready.id);assert.equal(budget.route?.upstreamModel,alias);assert.equal(budget.route?.revision,4)
  assert.equal(budget.snapshot.cost.input,'6.000000');assert.equal(budget.reservedMicroCny,82500)
  const edited=await saveRoute({...base,expectedRevision:4,config})
  assert.equal(edited.status,'draft')
  await assert.rejects(()=>reserveMockBudget({requestId:randomUUID(),userId:user.id,keyId:key.id,checkId:check.id,maxInput:2000,maxOutput:1000,binding:{id:ready.id,revision:4}}),/版本/)
  const [frozen]=await db.select().from(requestBudgets).where(eq(requestBudgets.requestId,requestId))
  assert.equal(frozen.route?.revision,4);assert.equal(frozen.route?.upstreamModel,alias)
  await finishBudget(user.id,requestId,'not_dispatched')
  assert.equal(await getBalanceMicroCny(user.id),1000000)
  await approveMockRoute({id:edited.id,revision:5,checkId:check.id,actorId:user.id})
  await saveCnyDraft({modelRowId:model.id,expectedVersion:1,prices:{...prices,input:'22'},maxPromptTokens:10000,changedBy:user.id})
  await assert.rejects(()=>resolveMockRoute(args),/价格/)
  assert.equal((await db.select().from(modelRouteHistory).where(eq(modelRouteHistory.bindingId,draft.id))).length,6)
  assert.equal((await db.select().from(models).where(eq(models.id,model.id)))[0].status,'disabled')
  console.log('2B: explicit alias, no fallback, real draft isolation, cost evidence, revision locking and bound budget passed')
 }finally{
  await db.delete(requestBudgets).where(eq(requestBudgets.userId,user.id))
  const [binding]=await db.select().from(modelRoutes).where(eq(modelRoutes.modelRowId,model.id))
  if(binding){await db.delete(modelRouteHistory).where(eq(modelRouteHistory.bindingId,binding.id));await db.delete(modelRoutes).where(eq(modelRoutes.id,binding.id))}
  await db.delete(modelPublishChecks).where(eq(modelPublishChecks.modelRowId,model.id))
  await db.delete(modelPriceHistory).where(eq(modelPriceHistory.modelRowId,model.id))
  await db.delete(models).where(eq(models.id,model.id))
  await db.delete(creditLedger).where(eq(creditLedger.userId,user.id))
  await db.delete(apiKeys).where(eq(apiKeys.userId,user.id))
  await db.delete(users).where(eq(users.id,user.id))
  await db.delete(productGroupSettings).where(eq(productGroupSettings.groupId,group))
  await db.delete(productGroupSettings).where(eq(productGroupSettings.groupId,otherGroup))
  server.close()
 }
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
