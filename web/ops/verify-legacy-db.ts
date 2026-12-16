/** 3C 旧站迁移验收：在同一 PostgreSQL 上建一个旧结构夹具库，演练不写入、写入幂等、汇率换算、Key 保留与分组映射、邮箱冲突跳过。 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { eq, inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import { users, apiKeys, creditLedger } from '../lib/db/schema'
import { migrateLegacy, parseGroupMap, parseRate, usdToCny } from '../lib/migrate/legacy'
import { getBalanceMicroCny } from '../lib/credits'
const target = new URL(process.env.YUNMENG_CNY_DEV_DATABASE_URL!)
const legacyName = 'yunmeng_legacy_fixture'
async function main() {
  assert.equal(usdToCny(1_000_000, parseRate('7.2')), 7_200_000); assert.equal(usdToCny(333, parseRate('7.1234')), 2372); assert.equal(usdToCny(-5, parseRate('7')), 0)
  assert.throws(() => parseRate('0')); assert.throws(() => parseRate('7.12345')); assert.throws(() => parseGroupMap('claude'))
  const admin = postgres({ host: target.hostname, port: Number(target.port), user: decodeURIComponent(target.username), password: decodeURIComponent(target.password), database: 'postgres', max: 1, onnotice: () => {} })
  await admin.unsafe('drop database if exists ' + legacyName); await admin.unsafe('create database ' + legacyName)
  const legacyUrl = new URL(target.toString()); legacyUrl.pathname = '/' + legacyName
  const legacy = postgres(legacyUrl.toString(), { max: 1, onnotice: () => {} })
  const s = randomUUID().slice(0, 8)
  const ids = { a: randomUUID(), b: randomUUID(), c: randomUUID() }, conflictOwner = randomUUID()
  try {
    await legacy.unsafe(`create table users (id uuid primary key, email text not null, password_hash text, email_verified_at timestamptz, newapi_user_id int, status text not null default 'active', role text not null default 'user', created_at timestamptz not null default now(), updated_at timestamptz not null default now());
      create table credit_ledger (id uuid primary key default gen_random_uuid(), user_id uuid not null, delta_micro_usd bigint not null, type text not null, ref_type text, ref_id text, note text, created_at timestamptz not null default now());
      create table api_keys (id uuid primary key, user_id uuid not null, name text not null, product_group text not null default 'claude', newapi_token_id int, key_hash text not null, key_prefix text, daily_limit_micro_usd bigint, status text not null default 'active', created_at timestamptz not null default now(), last_used_at timestamptz);`)
    await legacy`insert into users (id, email, password_hash, role) values (${ids.a}, ${'Old-A-' + s + '@test.local'}, 'hash-a', 'admin'), (${ids.b}, ${'old-b-' + s + '@test.local'}, 'hash-b', 'user'), (${ids.c}, ${'clash-' + s + '@test.local'}, null, 'user')`
    await legacy`insert into credit_ledger (user_id, delta_micro_usd, type) values (${ids.a}, 10000000, 'topup'), (${ids.a}, -2500000, 'usage'), (${ids.b}, 0, 'topup'), (${ids.c}, 5000000, 'topup')`
    const kh = ['hash1-' + s, 'hash2-' + s]
    await legacy`insert into api_keys (id, user_id, name, product_group, key_hash, key_prefix, daily_limit_micro_usd) values (${randomUUID()}, ${ids.a}, 'cc', 'claude', ${kh[0]}, 'sk-gr-ab…', 1000000), (${randomUUID()}, ${ids.a}, 'cx', 'codex', ${kh[1]}, 'sk-gr-cd…', null)`
    await db.insert(users).values({ id: conflictOwner, email: 'clash-' + s + '@test.local' })
    const map = parseGroupMap('claude:claude')
    const dry = await migrateLegacy(legacy, { rate: '7.2', groupMap: map, apply: false })
    assert.deepEqual([dry.users, dry.created, dry.conflicts.length, dry.credited, dry.creditedMicroCny, dry.keys, dry.keysDisabled], [3, 2, 1, 1, 54_000_000, 2, 1])
    assert.equal((await db.select().from(users).where(eq(users.id, ids.a))).length, 0)
    const run = await migrateLegacy(legacy, { rate: '7.2', groupMap: map, apply: true })
    assert.equal(run.credited, 1); assert.equal(run.keys, 2)
    const [ua] = await db.select().from(users).where(eq(users.id, ids.a))
    assert.equal(ua.email, 'old-a-' + s + '@test.local'); assert.equal(ua.passwordHash, 'hash-a'); assert.equal(ua.role, 'user')
    assert.equal(await getBalanceMicroCny(ids.a), 54_000_000)
    const keys = await db.select().from(apiKeys).where(eq(apiKeys.userId, ids.a))
    const cc = keys.find(k => k.keyHash === kh[0])!, cx = keys.find(k => k.keyHash === kh[1])!
    assert.equal(cc.status, 'active'); assert.equal(cc.dailyLimitMicroCny, 7_200_000); assert.equal(cx.status, 'disabled')
    assert.equal(await getBalanceMicroCny(conflictOwner), 0)
    const again = await migrateLegacy(legacy, { rate: '7.2', groupMap: map, apply: true })
    assert.equal(again.credited, 0); assert.equal(again.skippedKeys, 2); assert.equal(again.existing, 2)
    assert.equal(await getBalanceMicroCny(ids.a), 54_000_000)
    console.log('3C legacy migration: dry run, USD→CNY rate, idempotent credit, preserved key hashes and group mapping, email conflict skip passed')
  } finally {
    const all = [ids.a, ids.b, ids.c, conflictOwner]
    await db.delete(creditLedger).where(inArray(creditLedger.userId, all)); await db.delete(apiKeys).where(inArray(apiKeys.userId, all)); await db.delete(users).where(inArray(users.id, all))
    await legacy.end(); await admin.unsafe('drop database if exists ' + legacyName); await admin.end()
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
