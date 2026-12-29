/** 仅在隔离数据库、模拟 HTTP 与构建后的本机 Next.js 环境中运行。 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { SignJWT } from 'jose'
import { eq,inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import { models,users,apiKeys,creditLedger,usageDaily,usageCharges,modelPriceHistory,modelImportBatches,modelPublishChecks,productGroupSettings } from '../lib/db/schema'
import { requireCnyDevDatabaseUrl } from '../lib/db/dev-url'
import { createXlsx } from '../lib/pricing/excel/xlsx'
import { HEADERS } from '../lib/pricing/excel/validate'
import { previewExcel,commitExcel } from '../lib/pricing/excel/store'
import { saveCnyDraft } from '../lib/pricing/cny-store'
import { setCatalogVisibility,listPublicPrices } from '../lib/pricing/catalog-store'
import { checkModel,approveMockCheck } from '../lib/pricing/publish-store'
import { readDevChannels } from '../lib/newapi/model-availability'
import { evaluatePublish } from '../lib/pricing/publish-guard'
import { strictUsage } from '../lib/gateway/strict-usage'
import { recordCnyUsage } from '../lib/gateway/meter'
import { appendLedger,getBalanceMicroCny } from '../lib/credits'
import { listLedger } from '../lib/db/queries/ledger'
import { usageTotals } from '../lib/db/queries/usage'
const suffix=randomUUID(),modelId='gpt-e2e-'+suffix,group='e2e-'+suffix
const price={input:'11',output:'55',cacheRead:'1.1',cacheWrite:'13.75'}
const cost={input:'6',output:'30',cacheRead:'0.6',cacheWrite:'7.5'}
const origin='http://127.0.0.1:55441',mock='http://127.0.0.1:55440'
const use={prompt_tokens:1500,completion_tokens:200,prompt_tokens_details:{cached_tokens:500}}
let mode:'ok'|'missing'|'wrong'|'error'='ok',calls=0
const mockServer=createServer((req,res)=>{
 res.setHeader('Content-Type','application/json')
 if(req.method==='GET'&&req.url?.startsWith('/api/channel/?')){
  res.end(JSON.stringify({success:true,data:{total:1,items:[{id:8,name:'mock',status:1,group:'e2e-upstream',models:modelId,test_model:modelId,test_time:Math.floor(Date.now()/1000),response_time:20}]}}));return
 }
 if(req.method==='POST'&&req.url==='/v1/chat/completions'){
  calls++
  if(mode==='error'){res.statusCode=503;res.end(JSON.stringify({error:'mock failure'}));return}
  res.end(JSON.stringify({model:mode==='wrong'?'wrong-model':modelId,...(mode==='missing'?{}:{usage:use}),choices:[{message:{role:'assistant',content:'fixture'}}]}));return
 }
 res.statusCode=404;res.end('{}')
})
let child:ChildProcess|undefined,output=''
const userIds:string[]=[]
async function cookie(id:string,v?:number){
 const secret=process.env.AUTH_SECRET
 if(!secret||secret.length<32)throw new Error('CI fixture secret required')
 return 'gr_session='+await new SignJWT({userId:id,...(v===undefined?{}:{v})}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(secret))
}
async function html(path:string,session?:string){
 const res=await fetch(origin+path,{headers:session?{cookie:session}:{},redirect:'manual',signal:AbortSignal.timeout(10000)})
 return {status:res.status,body:await res.text(),location:res.headers.get('location')}
}
async function startWeb(){
 child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','55441'],{env:process.env,stdio:['ignore','pipe','pipe']})
 child.stdout?.on('data',x=>{output=(output+String(x)).slice(-12000)})
 child.stderr?.on('data',x=>{output=(output+String(x)).slice(-12000)})
 for(let i=0;i<60;i++){if(child.exitCode!==null)throw new Error('Next.js exited: '+output);try{if((await html('/')).status===200)return}catch{}await new Promise(r=>setTimeout(r,500))}
 throw new Error('Next.js 启动失败: '+output)
}
async function main(){
 requireCnyDevDatabaseUrl(process.env.YUNMENG_CNY_DEV_DATABASE_URL)
 await new Promise<void>((resolve,reject)=>{mockServer.once('error',reject);mockServer.listen(55440,'127.0.0.1',resolve)})
 process.env.YUNMENG_DEV_CHANNEL_CATALOG_URL=mock+'/'
 const [admin,customer,other]=await db.insert(users).values([{email:'admin-'+suffix+'@test.local',role:'admin'},{email:'customer-'+suffix+'@test.local'},{email:'other-'+suffix+'@test.local'}]).returning()
 userIds.push(admin.id,customer.id,other.id)
 await db.insert(productGroupSettings).values({groupId:group,displayName:'E2E fixture',ratio:1,status:'pending',protocol:'openai'})
 const file=createXlsx([HEADERS,[modelId,'11','55','1.1','13.75']])
 const batch=await previewExcel(file,admin.id);assert.equal(batch.counts.new,1)
 assert.equal((await db.select().from(models).where(eq(models.modelId,modelId))).length,0)
 await commitExcel(batch.id,admin.id)
 const [row]=await db.select().from(models).where(eq(models.modelId,modelId))
 assert.equal(row.priceVersion,1);assert.equal(row.status,'disabled')
 assert.equal((await listPublicPrices()).some(p=>p.modelId===modelId),false)
 await saveCnyDraft({modelRowId:row.id,expectedVersion:1,prices:price,maxPromptTokens:10000,changedBy:admin.id})
 await setCatalogVisibility([{id:row.id,version:2}],true)
 const {check}=await checkModel({modelRowId:row.id,expectedVersion:2,productGroup:group,upstreamGroup:'e2e-upstream',upstreamModel:modelId,channelId:8,costs:cost,evidence:'isolated simulated cost fixture',actorId:admin.id})
 await approveMockCheck(check.id,admin.id)
 const [approved]=await db.select().from(modelPublishChecks).where(eq(modelPublishChecks.id,check.id))
 assert.equal(approved.status,'mock_approved')
 const [key]=await db.insert(apiKeys).values({userId:customer.id,name:'fixture',keyHash:suffix,productGroup:group}).returning()
 await appendLedger({userId:customer.id,deltaMicroCny:1000000,type:'adjustment',note:'fixture funds'})
 // 模拟请求前从已审批证据读取费率，不从 Excel 或客户端接收成本。
 evaluatePublish({prices:approved.prices,costs:approved.costs,version:approved.priceVersion,contextWindow:approved.contextWindow,maxPromptTokens:approved.maxPromptTokens,productGroup:approved.productGroup,upstreamGroup:approved.upstreamGroup,upstreamModel:approved.upstreamModel,channelId:approved.channelId,channels:await readDevChannels()})
 const snapshot={modelId,version:approved.priceVersion,prices:approved.prices,costGroup:approved.upstreamGroup,cost:approved.costs,maxPromptTokens:approved.maxPromptTokens}
 const ctx={requestId:randomUUID(),userId:customer.id,keyId:key.id,requestedModel:modelId,snapshot}
 async function request(){
  const response=await fetch(mock+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:modelId}),signal:AbortSignal.timeout(5000),redirect:'error'})
  if(!response.ok)throw new Error('模拟上游失败')
  return strictUsage(await response.json(),modelId,'openai')
 }
 for(const m of ['missing','wrong','error'] as const){mode=m;await assert.rejects(request);assert.equal(await getBalanceMicroCny(customer.id),1000000)}
 mode='ok';const usage=await request();assert.deepEqual(usage,{input:1000,output:200,cacheRead:500,cacheWrite:0})
 // 先取响应再模拟中途改价；旧快照仍按 v2 结算，公开授权失效。
 await saveCnyDraft({modelRowId:row.id,expectedVersion:2,prices:{...price,input:'22'},maxPromptTokens:10000,changedBy:admin.id})
 assert.equal((await listPublicPrices()).some(p=>p.modelId===modelId),false)
 const results=await Promise.all(Array.from({length:6},()=>recordCnyUsage(ctx,usage)))
 assert.equal(results.filter(r=>r.applied).length,1)
 assert.equal(results[0].revenueMicroCny,22550);assert.equal(results[0].costMicroCny,12300)
 assert.equal(await getBalanceMicroCny(customer.id),977450)
 const bill=await listLedger(customer.id);assert.equal(bill.filter(x=>x.type==='usage').length,1)
 assert.equal(bill.find(x=>x.type==='usage')?.refId,ctx.requestId)
 const totals=await usageTotals(customer.id);assert.equal(totals.requests,1);assert.equal(totals.revenue,22550)
 assert.equal((await usageTotals(other.id)).requests,0);assert.equal((await listLedger(other.id)).length,0)
 assert.equal((await db.select().from(models).where(eq(models.id,row.id)))[0].status,'disabled')
 console.log('E2E: Excel → 价格历史 → 公开 → 模拟审批 → HTTP 用量 → 旧价幂等扣费 → 账单，全部通过')
 await startWeb()
 const adminCookie=await cookie(admin.id),customerCookie=await cookie(customer.id),otherCookie=await cookie(other.id)
 const hidden=await html('/pricing');assert.equal(hidden.status,200);assert.ok(!hidden.body.includes(modelId))
 await setCatalogVisibility([{id:row.id,version:3}],true)
 const visible=await html('/pricing');assert.equal(visible.status,200);assert.ok(visible.body.includes(modelId));assert.ok(visible.body.includes('价格预览'))
 assert.ok(!visible.body.includes('isolated simulated cost fixture'))
 const ops=await html('/ops-2f8a/models',adminCookie);assert.equal(ops.status,200);assert.ok(ops.body.includes(modelId));assert.ok(ops.body.includes('Excel'))
 for(const path of ['/ops-2f8a/models','/ops-2f8a/users','/ops-2f8a/users/'+other.id,'/ops-2f8a/groups','/ops-2f8a/credentials','/ops-2f8a','/ops-2f8a/connect','/ops-2f8a/units','/ops-2f8a/cards','/ops-2f8a/routes','/ops-2f8a/reviews']){
  const denied=await html(path,customerCookie)
  assert.ok(!denied.body.includes(modelId),'运营模型泄漏 '+path)
  assert.ok(!denied.body.includes(other.email),'其他用户资料泄漏 '+path)
  assert.ok(!denied.body.includes(group),'运营分组泄漏 '+path)
  assert.ok(denied.body.includes('不是管理员')||denied.status>=300,'未正确拒绝 '+path)
 }
 const routePage=await html('/ops-2f8a/routes',adminCookie);assert.equal(routePage.status,200);assert.ok(routePage.body.includes('路由绑定'))
 const old=await html('/ops-2f8a/pricing',adminCookie);assert.equal(old.status,404)
 const reviews=await html('/ops-2f8a/reviews',adminCookie);assert.equal(reviews.status,200);assert.ok(reviews.body.includes('拿不准上游有没有收费'))
 const hiddenOps=await html('/ops-2f8a/models');assert.ok(!hiddenOps.body.includes(modelId))
 const anonymous=await html('/dashboard');assert.ok(anonymous.status>=300&&anonymous.status<400)
 const ledger=await html('/dashboard/billing',customerCookie);assert.equal(ledger.status,200);assert.ok(ledger.body.includes(modelId));assert.ok(ledger.body.includes('资金流水'))
 const foreign=await html('/dashboard/billing',otherCookie);assert.equal(foreign.status,200);assert.ok(!foreign.body.includes(modelId))
 // 个人中心显示会员编号；登录版本加 1 后旧登录（含没有版本号的旧 cookie）失效，新版本有效
 const account=await html('/dashboard/account',otherCookie);assert.equal(account.status,200)
 const [numbered]=await db.select({no:users.memberNo}).from(users).where(eq(users.id,other.id));assert.match(numbered.no??'',/^\d{8}$/);assert.ok(account.body.includes(numbered.no!.slice(0,4)+' '+numbered.no!.slice(4)))
 await db.update(users).set({sessionVersion:1}).where(eq(users.id,other.id))
 for(const stale of [otherCookie,await cookie(other.id,0),await cookie(other.id,2)]){const r=await html('/dashboard/account',stale);assert.ok(r.status>=300&&r.status<400)}
 assert.equal((await html('/dashboard/account',await cookie(other.id,1))).status,200)
 assert.ok((await html('/login')).body.includes('/forgot-password'));assert.ok((await html('/forgot-password')).body.includes('发邮件给客服'))
 const usePage=await html('/dashboard',customerCookie);assert.equal(usePage.status,200);assert.ok(usePage.body.includes(modelId))
 const template=await fetch(origin+'/ops-2f8a/excel-template',{headers:{cookie:adminCookie}});assert.equal(template.status,200);assert.ok(template.headers.get('content-type')?.includes('spreadsheetml'))
 const forbidden=await fetch(origin+'/ops-2f8a/excel-template',{headers:{cookie:customerCookie}});assert.equal(forbidden.status,403)
 const before=calls
 for(const p of ['/v1/chat/completions','/v1/messages','/api/webhook/nowpayments/fixture']){
  const r=await fetch(origin+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:modelId}),redirect:'manual'});assert.equal(r.status,503)
 }
 assert.equal(calls,before);assert.equal(await getBalanceMicroCny(customer.id),977450)
 console.log('HTTP: 首页、公开价格、管理员门禁、模板下载、账单隔离、真实网关及旧支付关闭，全部通过')
}
async function cleanup(){
 if(child&&child.exitCode===null){child.kill('SIGTERM');await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(r,3000))]);if(child.exitCode===null)child.kill('SIGKILL')}
 mockServer.close()
 if(userIds.length){
  await db.delete(usageCharges).where(inArray(usageCharges.userId,userIds))
  await db.delete(usageDaily).where(inArray(usageDaily.userId,userIds))
  await db.delete(creditLedger).where(inArray(creditLedger.userId,userIds))
  await db.delete(apiKeys).where(inArray(apiKeys.userId,userIds))
  await db.delete(modelImportBatches).where(inArray(modelImportBatches.actorId,userIds))
  await db.delete(users).where(inArray(users.id,userIds))
 }
 const [row]=await db.select({id:models.id}).from(models).where(eq(models.modelId,modelId))
 if(row){await db.delete(modelPublishChecks).where(eq(modelPublishChecks.modelRowId,row.id));await db.delete(modelPriceHistory).where(eq(modelPriceHistory.modelRowId,row.id));await db.delete(models).where(eq(models.id,row.id))}
 await db.delete(productGroupSettings).where(eq(productGroupSettings.groupId,group))
}
main().then(async()=>{await cleanup();process.exit(0)}).catch(async e=>{console.error(e,output);try{await cleanup()}catch(err){console.error(err)}process.exit(1)})
