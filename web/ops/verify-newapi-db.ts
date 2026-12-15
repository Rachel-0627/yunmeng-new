/** 独立 PostgreSQL 夹具：迁移演练、阻塞、快照、并发、防重及零余额凭证。 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import bcrypt from 'bcryptjs'
import { eq,inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import { users,creditLedger,newapiMigrationReceipts } from '../lib/db/schema'
import { migrateNewapi,quotaToMicroCny } from '../lib/migrate/newapi'
import { getBalanceMicroCny } from '../lib/credits'
import { verifyPassword } from '../lib/auth/password'
const target=new URL(process.env.YUNMENG_CNY_DEV_DATABASE_URL!)
const fixture='yunmeng_newapi_fixture'
const quotaPerYuan=500000
async function main(){
 assert.equal(quotaToMicroCny(500000,quotaPerYuan),1000000)
 assert.equal(quotaToMicroCny('1',quotaPerYuan),2)
 assert.equal(quotaToMicroCny('0',quotaPerYuan),0)
 for(const value of ['-5','1.5','9007199254740993','x'])assert.throws(()=>quotaToMicroCny(value,quotaPerYuan))
 assert.throws(()=>quotaToMicroCny('1',3),/精确/)
 assert.throws(()=>quotaToMicroCny('1',0),/比例|quotaPerYuan/)
 const admin=postgres({host:target.hostname,port:Number(target.port),user:decodeURIComponent(target.username),password:decodeURIComponent(target.password),database:'postgres',max:1,onnotice:()=>{}})
 await admin.unsafe('drop database if exists '+fixture);await admin.unsafe('create database '+fixture)
 const url=new URL(target.toString());url.pathname='/'+fixture
 const old=postgres(url.toString(),{max:1,onnotice:()=>{}})
 const s=randomUUID().slice(0,8),base=900000000+Math.floor(Math.random()*1000000),clashOwner=randomUUID(),clashEmail='clash-'+s+'@test.local'
 const hash=bcrypt.hashSync('old-pass-123',10)
 const ids=Array.from({length:9},(_,i)=>base+i+1)
 const dry=()=>migrateNewapi(old,{apply:false,quotaPerYuan})
 const apply=(expectedPlan:string)=>migrateNewapi(old,{apply:true,quotaPerYuan,expectedPlan})
 try{
  await old.unsafe('create table users (id bigserial primary key,username text unique,password text not null,role bigint,status bigint,email text,quota bigint,deleted_at timestamptz,created_at bigint)')
  const values=[
   [1,' Old-A-'+s+'@Test.local ',5000000,1,hash],
   [2,'old-b-'+s+'@test.local',0,2,hash],
   [3,'',9000000,1,hash],
   [4,clashEmail,1000000,1,hash],
   [5,'gone-'+s+'@test.local',7000000,1,hash],
   [6,'neg-'+s+'@test.local',-10,1,hash],
   [7,'duplicate-'+s+'@test.local',5,1,hash],
   [8,'DUPLICATE-'+s+'@test.local',7,1,hash],
   [9,'invalid-'+s+'@test.local',11,1,'not-a-hash']
  ] as const
  for(const [i,email,quota,status,password] of values)await old`insert into users(id,username,password,email,role,status,quota,created_at) values(${base+i},${'u'+i+s},${password},${email},100,${status},${quota},1756200000)`
  await old`update users set deleted_at=now() where id=${base+5}`
  await db.insert(users).values({id:clashOwner,email:clashEmail})
  const blocked=await dry()
  assert.equal(blocked.totalUsers,9);assert.equal(blocked.activeUsers,8);assert.equal(blocked.deletedUsers,1)
  assert.equal(blocked.readyUsers,2);assert.equal(blocked.blockedUsers,6);assert.equal(blocked.unconvertibleUsers,1)
  assert.equal(blocked.totals.readyMicroCny,'10000000')
  assert.equal(blocked.totals.blockedMicroCny,'20000046')
  assert.equal(blocked.totals.deletedConvertibleMicroCny,'14000000')
  assert.equal(blocked.totals.activeNegativeQuota,'-10')
  assert.ok(!JSON.stringify(blocked).includes(hash));assert.ok(!JSON.stringify(blocked).includes(clashEmail))
  await assert.rejects(()=>apply(blocked.planHash),/阻塞/)
  await assert.rejects(()=>migrateNewapi(old,{apply:true,quotaPerYuan}),/planHash/)
  assert.equal((await db.select().from(users).where(inArray(users.newapiUserId,ids))).length,0)
  // 仅夹具处理阻塞；真实用户不能通过删除来消除债务。
  await old`update users set deleted_at=now() where id in ${old([base+3,base+4,base+6,base+7,base+8,base+9])}`
  const plan=await dry();assert.equal(plan.blockedUsers,0);assert.equal(plan.readyUsers,2)
  await old`update users set quota=5000001 where id=${base+1}`
  await assert.rejects(()=>apply(plan.planHash),/变化/)
  await old`update users set quota=5000000 where id=${base+1}`
  const approved=await dry()
  const race=await Promise.allSettled([apply(approved.planHash),apply(approved.planHash)])
  assert.equal(race.filter(x=>x.status==='fulfilled').length,1)
  const [ua]=await db.select().from(users).where(eq(users.newapiUserId,base+1))
  const [ub]=await db.select().from(users).where(eq(users.newapiUserId,base+2))
  assert.equal(ua.email,'old-a-'+s+'@test.local');assert.equal(ua.role,'user');assert.equal(ua.status,'active');assert.equal(ub.status,'suspended')
  assert.equal(await verifyPassword('old-pass-123',ua.passwordHash),true)
  assert.equal(await getBalanceMicroCny(ua.id),10000000);assert.equal(await getBalanceMicroCny(ub.id),0);assert.equal(await getBalanceMicroCny(clashOwner),0)
  assert.equal((await db.select().from(newapiMigrationReceipts).where(inArray(newapiMigrationReceipts.sourceUserId,ids))).length,2)
  const repeat=await dry();assert.equal(repeat.readyUsers,0);assert.equal(repeat.alreadyMigratedUsers,2);assert.equal(repeat.totals.alreadyMigratedMicroCny,'10000000')
  assert.equal((await apply(repeat.planHash)).totals.appliedMicroCny,'0')
  await old`update users set quota=1 where id=${base+2}`
  const changed=await dry();assert.equal(changed.blockedUsers,1);assert.match(changed.rows.find(x=>x.sourceId===String(base+2))!.reason,/不一致/)
  await assert.rejects(()=>apply(changed.planHash),/阻塞/)
  assert.equal(await getBalanceMicroCny(ub.id),0)
  // 旧版历史映射没有凭证：禁止猜测或补记。
  await db.insert(users).values({email:'legacy-'+s+'@test.local',newapiUserId:base+3})
  await old`update users set deleted_at=null,email=${'legacy-'+s+'@test.local'} where id=${base+3}`
  const legacy=await dry();assert.match(legacy.rows.find(x=>x.sourceId===String(base+3))!.reason,/历史迁移/)
  await assert.rejects(()=>db.insert(users).values({email:'second-'+s+'@test.local',newapiUserId:base+1}))
  assert.equal(await getBalanceMicroCny(ua.id),10000000)
  console.log('newapi migration: exact arithmetic, full report, blocked batch, stale plan, concurrent apply, zero receipt, password, mapping uniqueness passed')
 }finally{
  const migrated=(await db.select({id:users.id}).from(users).where(inArray(users.newapiUserId,ids))).map(x=>x.id)
  await db.delete(newapiMigrationReceipts).where(inArray(newapiMigrationReceipts.sourceUserId,ids))
  await db.delete(creditLedger).where(inArray(creditLedger.userId,[...migrated,clashOwner]))
  await db.delete(users).where(inArray(users.id,[...migrated,clashOwner]))
  await old.end();await admin.unsafe('drop database if exists '+fixture);await admin.end()
 }
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
