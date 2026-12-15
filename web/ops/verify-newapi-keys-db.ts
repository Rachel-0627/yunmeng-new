import assert from 'node:assert/strict'
import {randomUUID,randomBytes} from 'node:crypto'
import postgres from 'postgres'
import bcrypt from 'bcryptjs'
import {eq} from 'drizzle-orm'
import {db} from '../lib/db'
import {users,apiKeys,creditLedger,newapiMigrationReceipts,models,modelRoutes,productGroupSettings} from '../lib/db/schema'
import {migrateNewapi} from '../lib/migrate/newapi'
import {migrateNewapiKeys} from '../lib/migrate/newapi-keys'
import {extractKey,hashKey,legacyKeyPlaintext,generateKey} from '../lib/keys'
import {findActiveKeyByHash,revokeKey} from '../lib/db/queries/keys'
import {resolveRoute} from '../lib/gateway/route-store'
import {holdUnits} from '../lib/billing/unit'
import {GET as listModels} from '../app/v1/models/route'
import {GET as usageInfo} from '../app/v1/usage/route'
import type {RouteConfig} from '../lib/gateway/route-types'
const target=new URL(process.env.YUNMENG_CNY_DEV_DATABASE_URL!)
async function main(){
 const fixture='yunmeng_key_fixture',admin=postgres({host:target.hostname,port:Number(target.port),user:decodeURIComponent(target.username),password:decodeURIComponent(target.password),database:'postgres',max:1,onnotice:()=>{}})
 await admin.unsafe('drop database if exists '+fixture);await admin.unsafe('create database '+fixture)
 const url=new URL(target);url.pathname='/'+fixture
 const old=postgres(url.toString(),{max:1,onnotice:()=>{}})
 const suffix=randomUUID(),sourceId=810000000+Math.floor(Math.random()*1000000),group='legacy-fixture-'+suffix,id='legacy-model-'+suffix,other='other-model-'+suffix
 const secret=randomBytes(24).toString('hex'),plaintext=legacyKeyPlaintext(secret),hash=hashKey(plaintext),bad=randomBytes(24).toString('hex')
 const mapping=[{userGroup:'default',tokenGroup:'default',targetGroup:group,models:[id]}]
 const config:RouteConfig={mode:'mock',provider:'local-mock',origin:'http://127.0.0.1:55440',upstreamGroup:'fixture',upstreamModel:id,channelId:1,protocol:'openai',authStyle:'bearer',credentialRef:null,costs:{input:'1',output:'2',cacheRead:null,cacheWrite:null},evidence:'fixture only'}
 const dry=()=>migrateNewapiKeys(old,{mapping,apply:false})
 const apply=(expectedPlan:string)=>migrateNewapiKeys(old,{mapping,apply:true,expectedPlan})
 try{
  await old.unsafe('create table users(id bigint primary key,username text,password text,email text,status bigint,quota bigint,created_at bigint,deleted_at timestamptz,"group" text)')
  await old.unsafe('create table tokens(id bigint primary key,user_id bigint,key text,status bigint,name text,expired_time bigint default -1,unlimited_quota boolean default true,model_limits_enabled boolean default false,model_limits text default \'\',allow_ips text default \'\',"group" text,cross_group_retry boolean default false,deleted_at timestamptz)')
  await old`insert into users values(${sourceId},'fixture',${bcrypt.hashSync('old-pass-123',10)},${suffix+'@test.local'},1,5000000,1756200000,null,'default')`
  await old`insert into tokens(id,user_id,key,status,name,"group") values(1,${sourceId},${secret},1,'active','default'),(2,${sourceId},${bad},2,'disabled','default')`
  await old`insert into tokens(id,user_id,key,status,name,"group",unlimited_quota) values(3,${sourceId},${randomBytes(24).toString('hex')},1,'limited','default',false)`
  const initial=await migrateNewapi(old,{apply:false,quotaPerYuan:500000})
  await migrateNewapi(old,{apply:true,quotaPerYuan:500000,expectedPlan:initial.planHash})
  const [user]=await db.select().from(users).where(eq(users.newapiUserId,sourceId))
  await db.insert(productGroupSettings).values({groupId:group,ratio:1,status:'pending',protocol:'openai'})
  for(const modelId of [id,other]){
   const [model]=await db.insert(models).values({modelId,upstreamId:modelId,displayName:modelId,productGroup:group,listInput:0,listOutput:0,listCacheRead:0,listCacheWrite:0,upstreamCny:{}}).returning()
   await db.insert(modelRoutes).values({modelRowId:model.id,productGroup:group,priceVersion:1,config:{...config,upstreamModel:modelId},actorId:'fixture',status:'mock_ready'})
  }
  const blocked=await dry();assert.equal(blocked.ready,1);assert.equal(blocked.excluded,1);assert.equal(blocked.blocked,1)
  assert.ok(!JSON.stringify(blocked).includes(secret));assert.ok(!JSON.stringify(blocked).includes(hash))
  await assert.rejects(()=>apply(blocked.planHash),/阻塞/)
  assert.equal(await findActiveKeyByHash(hash),null)
  await old`update tokens set status=2 where id=3`
  const plan=await dry();assert.equal(plan.blocked,0)
  await old`update tokens set allow_ips='192.0.2.1' where id=1`
  await assert.rejects(()=>apply(plan.planHash),/变化/)
  assert.equal((await dry()).blocked,1)
  await old`update tokens set allow_ips='' where id=1`
  const ready=await dry()
  const race=await Promise.allSettled([apply(ready.planHash),apply(ready.planHash)])
  assert.equal(race.filter(x=>x.status==='fulfilled').length,1)
  const found=await findActiveKeyByHash(hash);assert.ok(found)
  assert.equal(found.user.id,user.id);assert.equal(found.key.newapiTokenId,1);assert.deepEqual(found.key.legacyModelScope,[id])
  assert.equal(extractKey(new Headers({Authorization:'Bearer '+plaintext})),plaintext)
  assert.equal(extractKey(new Headers({'x-api-key':plaintext})),plaintext)
  assert.equal(extractKey(new Headers({Authorization:'Bearer '+secret})),null)
  assert.equal(extractKey(new Headers({Authorization:'Bearer '+plaintext+'-extra'})),null)
  const native=generateKey();assert.equal(extractKey(new Headers({Authorization:'Bearer '+native.plaintext})),native.plaintext)
  await assert.rejects(()=>resolveRoute({userId:user.id,keyId:found.key.id,modelId:other,protocol:'openai'}),/密钥/)
  await assert.rejects(()=>holdUnits({requestId:randomUUID(),userId:user.id,keyId:found.key.id,modelId:other,version:1,variant:'standard',units:1}),/按次/)
  process.env.YUNMENG_PUBLIC_GATEWAY='on'
  const req=new Request('http://localhost/v1/models',{headers:{Authorization:'Bearer '+plaintext,'X-Forwarded-For':'203.0.113.71'}})
  const res=await listModels(req);assert.equal(res.status,200)
  const data=await res.json() as {data:{id:string}[]};assert.deepEqual(data.data.map(x=>x.id),[id])
  assert.equal((await usageInfo(req)).status,403)
  assert.equal(await revokeKey(user.id,found.key.id),true)
  const repeat=await dry();assert.equal(repeat.alreadyMigrated,1);assert.equal((await apply(repeat.planHash)).applied,0)
  assert.equal(await findActiveKeyByHash(hash),null)
  await old.unsafe('alter table tokens add column unknown_policy text')
  await assert.rejects(dry,/结构/)
  console.log('old-key migration: dry-run, restricted token block, stale plan, concurrent apply, SHA-256 auth, scope, media/usage denial, revoke preservation passed')
 }finally{
  const [u]=await db.select().from(users).where(eq(users.newapiUserId,sourceId))
  if(u){await db.delete(apiKeys).where(eq(apiKeys.userId,u.id));await db.delete(newapiMigrationReceipts).where(eq(newapiMigrationReceipts.sourceUserId,sourceId));await db.delete(creditLedger).where(eq(creditLedger.userId,u.id));await db.delete(users).where(eq(users.id,u.id))}
  await db.delete(modelRoutes).where(eq(modelRoutes.productGroup,group));await db.delete(models).where(eq(models.productGroup,group));await db.delete(productGroupSettings).where(eq(productGroupSettings.groupId,group))
  await old.end();await admin.unsafe('drop database if exists '+fixture);await admin.end()
 }
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
