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
import { handleMockStream } from '../lib/gateway/stream'
import { parseStream } from '../lib/gateway/stream-request'
import type { RouteProtocol } from '../lib/gateway/route-types'
const suffix=randomUUID(),modelId='fixture-'+suffix
const configs=(['openai','anthropic'] as const).map((protocol,i)=>({protocol,group:'group-'+i+'-'+suffix,upstreamGroup:'upstream-'+i,alias:'alias-'+i+'-'+suffix,channelId:i+1,generated:generateKey()}))
const prices={input:'11',output:'55',cacheRead:'1.1',cacheWrite:'13.75'},costs={input:'6',output:'30',cacheRead:'0.6',cacheWrite:'7.5'}
let mode='ok',calls=0,leaked=false,release:undefined|(()=>void),tailSent=false
const upstream=createServer(async(req,res)=>{
 if(req.method==='GET'){
  const items=configs.map(c=>({id:c.channelId,name:'mock',status:1,group:c.upstreamGroup,models:c.alias,test_model:c.alias,test_time:Math.floor(Date.now()/1000),response_time:20}))
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify({success:true,data:{items,total:items.length}}));return
 }
 calls++
 if(req.headers.authorization||req.headers['x-api-key']||req.headers.cookie)leaked=true
 const chunks:Buffer[]=[];for await(const c of req)chunks.push(Buffer.from(c))
 const b=JSON.parse(Buffer.concat(chunks).toString())
 const config=configs.find(c=>c.alias===b.model)
 if(!config||b.stream!==true||req.url!==(config.protocol==='openai'?'/v1/chat/completions':'/v1/messages')||(config.protocol==='openai'&&b.stream_options?.include_usage!==true)){res.statusCode=400;res.end('{}');return}
 res.setHeader('Content-Type','text/event-stream');res.flushHeaders()
 const send=(data:unknown,event?:string)=>res.write((event?'event: '+event+'\n':'')+'data: '+(typeof data==='string'?data:JSON.stringify(data))+'\n\n')
 const open=(choices:unknown[],usage:unknown=null)=>({id:'mock-one',object:'chat.completion.chunk',model:mode==='wrong'?'wrong':config.alias,choices,usage})
 const anth=(type:string,extra:object={})=>send({type,...extra},type)
 if(config.protocol==='openai')send(open([{index:0,delta:{content:'hello'},finish_reason:null}]))
 else{
  anth('message_start',{message:{id:'a',model:config.alias,content:[],usage:{input_tokens:1000,output_tokens:1,cache_read_input_tokens:500,cache_creation_input_tokens:100}}})
  anth('content_block_start',{index:0,content_block:{type:'text',text:''}})
  anth('content_block_delta',{index:0,delta:{type:'text_delta',text:'hello'}})
  anth('content_block_stop',{index:0})
 }
 if(mode==='gate'||mode==='cancel')await new Promise<void>(resolve=>{release=resolve;res.once('close',resolve)})
 if(res.destroyed)return
 tailSent=true
 if(mode==='truncated'){res.end();return}
 if(mode==='badjson'){send('{');res.end();return}
 if(config.protocol==='openai'){
  send(open([{index:0,delta:{},finish_reason:'stop'}]))
  if(mode!=='missing')send(open([],{prompt_tokens:1500,completion_tokens:mode==='overshoot'?1001:200,prompt_tokens_details:{cached_tokens:500}}))
  send('[DONE]')
 }else{
  anth('message_delta',{delta:{stop_reason:'end_turn'},usage:{output_tokens:200}})
  anth('message_stop')
 }
 res.end()
})
async function listen(server:typeof upstream,port:number){await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve)})}
async function main(){
 const request={model:modelId,messages:[{role:'user',content:'hello'}],max_tokens:1000,stream:true}
 assert.throws(()=>parseStream({...request,stream:false},'openai'))
 await listen(upstream,55440)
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
  const send=(i=0,body:unknown=request,key=configs[i].generated.plaintext)=>handleMockStream(new Request('http://127.0.0.1:55442/internal',{method:'POST',headers:{'Content-Type':'application/json',...(i===0?{Authorization:'Bearer '+key}:{'x-api-key':key}),Cookie:'test=must-not-forward'},body:JSON.stringify(body)}),configs[i].protocol)
  assert.equal((await send(0,request,'wrong')).status,401)
  assert.equal((await send(0,{...request,stream:false})).status,400)
  assert.equal((await send()).status,402);assert.equal(calls,0)
  await appendLedger({userId:user.id,deltaMicroCny:5000000,type:'adjustment'})
  mode='gate';tailSent=false
  const res=await send();assert.equal(res.status,200);assert.ok(res.headers.get('content-type')?.includes('text/event-stream'))
  const id=res.headers.get('x-request-id')!,reader=res.body!.getReader(),decoder=new TextDecoder()
  const first=await reader.read();assert.ok(decoder.decode(first.value).includes('hello'));assert.equal(tailSent,false)
  assert.equal((await db.select().from(requestBudgets).where(eq(requestBudgets.requestId,id)))[0].status,'pending')
  release!()
  let rest='';while(true){const x=await reader.read();if(x.done)break;rest+=decoder.decode(x.value)}
  assert.ok(rest.includes('[DONE]'));assert.ok(rest.includes(modelId))
  const [settled]=await db.select().from(requestBudgets).where(eq(requestBudgets.requestId,id));assert.equal(settled.status,'settled');assert.equal(settled.actualMicroCny,22550)
  mode='ok';const ar=await send(1);assert.equal(ar.status,200);const at=await ar.text();assert.ok(at.includes('event: message_stop'));assert.ok(at.includes(modelId))
  assert.equal(await getBalanceMicroCny(user.id),4953525)
  for(const m of ['missing','wrong','truncated','badjson','overshoot']){
   mode=m;const r=await send();assert.equal(r.status,200);const txt=await r.text();assert.ok(!txt.includes('[DONE]'));assert.ok(txt.includes('api_error'))
   const [b]=await db.select().from(requestBudgets).where(eq(requestBudgets.requestId,r.headers.get('x-request-id')!));assert.equal(b.status,'review');assert.ok(b.dispatchedAt)
  }
  mode='cancel';const cr=await send();const rr=cr.body!.getReader();await rr.read();await rr.cancel()
  const [cancelled]=await db.select().from(requestBudgets).where(eq(requestBudgets.requestId,cr.headers.get('x-request-id')!));assert.equal(cancelled.status,'review')
  assert.equal(await getBalanceMicroCny(user.id),4953525)
  assert.equal((await db.select().from(usageCharges).where(eq(usageCharges.userId,user.id))).length,2)
  assert.equal(calls,8);assert.equal(leaked,false)
  console.log('2D progressive streaming, gated terminal, two protocols, malformed/partial stream and cancellation holds passed')
 }finally{
  await db.delete(requestBudgets).where(eq(requestBudgets.userId,user.id))
  await db.delete(usageCharges).where(eq(usageCharges.userId,user.id));await db.delete(usageDaily).where(eq(usageDaily.userId,user.id));await db.delete(creditLedger).where(eq(creditLedger.userId,user.id));await db.delete(apiKeys).where(eq(apiKeys.userId,user.id))
  const bindings=await db.select().from(modelRoutes).where(eq(modelRoutes.modelRowId,model.id))
  if(bindings.length)await db.delete(modelRouteHistory).where(inArray(modelRouteHistory.bindingId,bindings.map(b=>b.id)))
  await db.delete(modelRoutes).where(eq(modelRoutes.modelRowId,model.id));await db.delete(modelPublishChecks).where(eq(modelPublishChecks.modelRowId,model.id));await db.delete(modelPriceHistory).where(eq(modelPriceHistory.modelRowId,model.id));await db.delete(models).where(eq(models.id,model.id))
  await db.delete(productGroupSettings).where(inArray(productGroupSettings.groupId,configs.map(c=>c.group)));await db.delete(users).where(eq(users.id,user.id))
  release?.();upstream.close()
 }
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
