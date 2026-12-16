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
import { handleMockNonstream } from '../lib/gateway/nonstream'
import { parseNonstream } from '../lib/gateway/nonstream-request'
import type { RouteProtocol } from '../lib/gateway/route-types'
const suffix=randomUUID(),modelId='fixture-'+suffix
const configs=(['openai','anthropic'] as const).map((protocol,i)=>({protocol,group:'group-'+i+'-'+suffix,upstreamGroup:'upstream-'+i,alias:'alias-'+i+'-'+suffix,channelId:i+1,generated:generateKey()}))
const prices={input:'11',output:'55',cacheRead:'1.1',cacheWrite:'13.75'},costs={input:'6',output:'30',cacheRead:'0.6',cacheWrite:'7.5'}
let mode='ok',calls=0,leaked=false
const upstream=createServer(async(req,res)=>{
 res.setHeader('Content-Type','application/json')
 if(req.method==='GET'){
  const items=configs.map(c=>({id:c.channelId,name:'mock',status:1,group:c.upstreamGroup,models:c.alias,test_model:c.alias,test_time:Math.floor(Date.now()/1000),response_time:20}))
  res.end(JSON.stringify({success:true,data:{items,total:items.length}}));return
 }
 calls++
 if(req.headers.authorization||req.headers['x-api-key']||req.headers.cookie)leaked=true
 const chunks:Buffer[]=[];for await(const c of req)chunks.push(Buffer.from(c))
 const b=JSON.parse(Buffer.concat(chunks).toString())
 const config=configs.find(c=>c.alias===b.model)
 if(!config||b.stream!==false||req.url!==(config.protocol==='openai'?'/v1/chat/completions':'/v1/messages')){res.statusCode=400;res.end('{}');return}
 if(mode==='error'){res.statusCode=503;res.end(JSON.stringify({error:'secret fixture upstream error'}));return}
 if(mode==='redirect'){res.statusCode=302;res.setHeader('Location','http://127.0.0.1:55440/never');res.end();return}
 if(mode==='badjson'){res.end('{');return}
 const usage=config.protocol==='openai'?{prompt_tokens:1500,completion_tokens:mode==='overshoot'?1001:200,prompt_tokens_details:{cached_tokens:500}}:{input_tokens:1000,output_tokens:200,cache_read_input_tokens:500,cache_creation_input_tokens:100}
 res.end(JSON.stringify({model:mode==='wrong'?'wrong-model':config.alias,...(mode==='missing'?{}:{usage}),...(config.protocol==='openai'?{choices:[{message:{role:'assistant',content:'fixture'}}]}:{content:[{type:'text',text:'fixture'}]})}))
})
// 此 HTTP 监听器只存在于 CI 脚本，不注册到 Next.js 公共路由。
const gateway=createServer(async(req,res)=>{
 try{
  const chunks:Buffer[]=[];for await(const c of req)chunks.push(Buffer.from(c))
  const protocol:RouteProtocol=req.url==='/v1/messages'?'anthropic':'openai'
  const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
  const result=await handleMockNonstream(new Request('http://127.0.0.1:55442'+req.url,{method:'POST',headers,body:Buffer.concat(chunks).toString()}),protocol)
  res.statusCode=result.status;result.headers.forEach((v,k)=>res.setHeader(k,v));res.end(await result.text())
 }catch{res.statusCode=500;res.end('{}')}
})
async function listen(server:typeof upstream,port:number){await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve)})}
async function main(){
 const request={model:modelId,messages:[{role:'user',content:'hello'}],max_tokens:1000}
 assert.throws(()=>parseNonstream({...request,stream:true},'openai'))
 assert.throws(()=>parseNonstream({...request,n:2},'openai'))
 assert.throws(()=>parseNonstream({...request,max_tokens:0},'openai'))
 await listen(upstream,55440);await listen(gateway,55442)
 process.env.YUNMENG_DEV_CHANNEL_CATALOG_URL='http://127.0.0.1:55440/'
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
  const send=(i=0,body:unknown=request,key=configs[i].generated.plaintext)=>fetch('http://127.0.0.1:55442'+(i===0?'/v1/chat/completions':'/v1/messages'),{method:'POST',headers:{'Content-Type':'application/json',...(i===0?{Authorization:'Bearer '+key}:{'x-api-key':key}),Cookie:'test=must-not-forward'},body:JSON.stringify(body)})
  assert.equal((await send(0,request,'wrong')).status,401)
  assert.equal((await send(0,{...request,stream:true})).status,400)
  assert.equal((await send(0,{...request,messages:[{role:'user',content:'x'.repeat(66000)}]})).status,400)
  assert.equal((await send(0,request,configs[1].generated.plaintext)).status,503)
  assert.equal((await send()).status,402);assert.equal(calls,0)
  await appendLedger({userId:user.id,deltaMicroCny:5000000,type:'adjustment'})
  for(const i of [0,1]){
   const res=await send(i);assert.equal(res.status,200);assert.equal((await res.json()).model,modelId)
   const id=res.headers.get('x-request-id')!
   const [b]=await db.select().from(requestBudgets).where(eq(requestBudgets.requestId,id))
   assert.equal(b.status,'settled');assert.ok(b.dispatchedAt);assert.equal(b.route?.upstreamModel,configs[i].alias)
   assert.equal(b.reservedMicroCny,192500);assert.equal(b.actualMicroCny,i===0?22550:23925)
   await assert.rejects(()=>claimMockDispatch(user.id,id),/派发/)
  }
  assert.equal(await getBalanceMicroCny(user.id),4953525)
  for(const m of ['missing','wrong','error','redirect','badjson','overshoot']){
   mode=m;const before:number=calls;const r=await send();assert.equal(r.status,503);assert.equal(calls,before+1)
   assert.ok(!(await r.text()).includes('secret fixture'))
   const [b]=await db.select().from(requestBudgets).where(eq(requestBudgets.requestId,r.headers.get('x-request-id')!))
   assert.equal(b.status,'review');assert.ok(b.dispatchedAt)
   await assert.rejects(()=>finishBudget(user.id,b.requestId,'not_dispatched'),/对账/)
  }
  const claim=await reserveBoundMockBudget({requestId:randomUUID(),userId:user.id,keyId:keyIds[0],modelId,protocol:'openai',maxInput:10000,maxOutput:1000})
  const race=await Promise.allSettled([claimMockDispatch(user.id,claim.budget.requestId),claimMockDispatch(user.id,claim.budget.requestId)])
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
  await finishBudget(user.id,claim.budget.requestId,'unknown')
  assert.equal((await db.select().from(usageCharges).where(eq(usageCharges.userId,user.id))).length,2)
  assert.equal(await getBalanceMicroCny(user.id),4953525)
  assert.equal(calls,8);assert.equal(leaked,false)
  console.log('2C authenticated HTTP OpenAI/Anthropic, alias mapping, budget, dispatch race, exact settlement, failure holds and secret isolation passed')
 }finally{
  await db.delete(requestBudgets).where(eq(requestBudgets.userId,user.id))
  await db.delete(usageCharges).where(eq(usageCharges.userId,user.id));await db.delete(usageDaily).where(eq(usageDaily.userId,user.id));await db.delete(creditLedger).where(eq(creditLedger.userId,user.id));await db.delete(apiKeys).where(eq(apiKeys.userId,user.id))
  const bindings=await db.select().from(modelRoutes).where(eq(modelRoutes.modelRowId,model.id))
  if(bindings.length)await db.delete(modelRouteHistory).where(inArray(modelRouteHistory.bindingId,bindings.map(b=>b.id)))
  await db.delete(modelRoutes).where(eq(modelRoutes.modelRowId,model.id));await db.delete(modelPublishChecks).where(eq(modelPublishChecks.modelRowId,model.id));await db.delete(modelPriceHistory).where(eq(modelPriceHistory.modelRowId,model.id));await db.delete(models).where(eq(models.id,model.id))
  await db.delete(productGroupSettings).where(inArray(productGroupSettings.groupId,configs.map(c=>c.group)));await db.delete(users).where(eq(users.id,user.id))
  gateway.close();upstream.close()
 }
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
