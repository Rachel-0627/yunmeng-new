/** 老站 new-api 迁移验收：建 new-api 结构夹具库，验证演练不写入、额度 1:1 换人民币、bcrypt 原密码可登录、无邮箱/已删除/邮箱冲突跳过、重复执行不重复入账。 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import bcrypt from 'bcryptjs'
import { eq, inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import { users, creditLedger } from '../lib/db/schema'
import { migrateNewapi, quotaToMicroCny } from '../lib/migrate/newapi'
import { getBalanceMicroCny } from '../lib/credits'
import { verifyPassword } from '../lib/auth/password'
const target = new URL(process.env.YUNMENG_CNY_DEV_DATABASE_URL!)
const fixture = 'yunmeng_newapi_fixture'
async function main() {
  assert.equal(quotaToMicroCny(500_000), 1_000_000); assert.equal(quotaToMicroCny(1), 2); assert.equal(quotaToMicroCny(-5), 0); assert.equal(quotaToMicroCny(1.5), 0)
  const admin = postgres({ host: target.hostname, port: Number(target.port), user: decodeURIComponent(target.username), password: decodeURIComponent(target.password), database: 'postgres', max: 1, onnotice: () => {} })
  await admin.unsafe('drop database if exists ' + fixture); await admin.unsafe('create database ' + fixture)
  const url = new URL(target.toString()); url.pathname = '/' + fixture
  const old = postgres(url.toString(), { max: 1, onnotice: () => {} })
  const s = randomUUID().slice(0, 8), base = 900_000_000 + Math.floor(Math.random() * 1_000_000)
  const clashOwner = randomUUID(), clashEmail = 'clash-' + s + '@test.local'
  const hash = bcrypt.hashSync('old-pass-123', 10)
  try {
    await old.unsafe(`create table users (id bigserial primary key, username text unique, password text not null, display_name text, role bigint default 1, status bigint default 1, email text, quota bigint default 0, used_quota bigint default 0, "group" varchar(64) default 'default', deleted_at timestamptz, created_at bigint)`)
    await old`insert into users (id, username, password, email, role, status, quota, created_at) values
      (${base + 1}, ${'a' + s}, ${hash}, ${' Old-A-' + s + '@Test.local '}, 100, 1, 5000000, 1756200000),
      (${base + 2}, ${'b' + s}, ${hash}, ${'old-b-' + s + '@test.local'}, 1, 2, 0, 1756200000),
      (${base + 3}, ${'c' + s}, ${hash}, '', 1, 1, 9000000, 1756200000),
      (${base + 4}, ${'d' + s}, ${hash}, ${clashEmail}, 1, 1, 1000000, 1756200000)`
    await old`insert into users (id, username, password, email, quota, deleted_at) values (${base + 5}, ${'e' + s}, ${hash}, ${'gone-' + s + '@test.local'}, 7000000, now())`
    await db.insert(users).values({ id: clashOwner, email: clashEmail })
    const dry = await migrateNewapi(old, { apply: false })
    assert.deepEqual([dry.users, dry.created, dry.noEmail.length, dry.conflicts.length, dry.credited, dry.creditedMicroCny], [4, 2, 1, 1, 1, 10_000_000])
    assert.equal((await db.select().from(users).where(eq(users.newapiUserId, base + 1))).length, 0)
    const run = await migrateNewapi(old, { apply: true })
    assert.equal(run.created, 2); assert.equal(run.credited, 1)
    const [ua] = await db.select().from(users).where(eq(users.newapiUserId, base + 1))
    assert.equal(ua.email, 'old-a-' + s + '@test.local'); assert.equal(ua.role, 'user'); assert.equal(ua.status, 'active')
    assert.equal(await verifyPassword('old-pass-123', ua.passwordHash), true); assert.equal(await verifyPassword('wrong-pass', ua.passwordHash), false)
    assert.equal(await getBalanceMicroCny(ua.id), 10_000_000)
    const [ub] = await db.select().from(users).where(eq(users.newapiUserId, base + 2))
    assert.equal(ub.status, 'suspended')
    assert.equal(await getBalanceMicroCny(clashOwner), 0)
    const again = await migrateNewapi(old, { apply: true })
    assert.equal(again.credited, 0); assert.equal(again.created, 0); assert.equal(again.existing, 2)
    assert.equal(await getBalanceMicroCny(ua.id), 10_000_000)
    console.log('newapi migration: dry run, quota→CNY 1:1, bcrypt login, no-email/deleted/conflict skip, idempotent credit passed')
  } finally {
    const migrated = (await db.select({ id: users.id }).from(users).where(inArray(users.newapiUserId, [base + 1, base + 2, base + 3, base + 4, base + 5]))).map(r => r.id)
    const all = [...migrated, clashOwner]
    await db.delete(creditLedger).where(inArray(creditLedger.userId, all)); await db.delete(users).where(inArray(users.id, all))
    await old.end(); await admin.unsafe('drop database if exists ' + fixture); await admin.end()
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
