/** 老站 new-api 迁移验收（含 API 密钥）：建 new-api 结构夹具库，验证演练不写入、额度 1:1 换人民币、bcrypt 原密码可登录、无邮箱/已删除/邮箱冲突跳过、重复执行不重复入账。 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import bcrypt from 'bcryptjs'
import { eq, inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import { users, creditLedger, apiKeys } from '../lib/db/schema'
import { migrateNewapiKeys } from '../lib/migrate/newapi-keys'
import { extractKey, hashKey } from '../lib/keys'
import { findActiveKeyByHash } from '../lib/db/queries/keys'
import { findUserForLogin, displayName, isPlaceholderEmail } from '../lib/auth/identity'
import { migrateNewapi, quotaToMicroCny } from '../lib/migrate/newapi'
import { getBalanceMicroCny } from '../lib/credits'
import { verifyPassword } from '../lib/auth/password'
import { migrateNewapiCards } from '../lib/migrate/newapi-cards'
import { redeemCode, hashCode } from '../lib/billing/redeem'
import { redeemBatches, redeemCodes } from '../lib/db/schema-redeem'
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
  const hex = () => randomUUID().replace(/-/g, '')
  const cards = [hex(), hex(), hex(), hex(), hex()]
  try {
    await old.unsafe(`create table users (id bigserial primary key, username text unique, password text not null, display_name text, role bigint default 1, status bigint default 1, email text, quota bigint default 0, used_quota bigint default 0, "group" varchar(64) default 'default', deleted_at timestamptz, created_at bigint)`)
    await old`insert into users (id, username, password, email, role, status, quota, created_at) values
      (${base + 1}, ${'a' + s}, ${hash}, ${' Old-A-' + s + '@Test.local '}, 100, 1, 5000000, 1756200000),
      (${base + 2}, ${'b' + s}, ${hash}, ${'old-b-' + s + '@test.local'}, 1, 2, 0, 1756200000),
      (${base + 3}, ${'c' + s}, ${hash}, '', 1, 1, 9000000, 1756200000),
      (${base + 4}, ${'d' + s}, ${hash}, ${clashEmail}, 1, 1, 1000000, 1756200000),
      (${base + 6}, ${'F' + s + '@Test.local'}, ${hash}, null, 1, 1, 0, 1756200000),
      (${base + 7}, ${'x ' + s + '@y'}, ${hash}, '', 1, 1, 0, 1756200000)`
    await old`insert into users (id, username, password, email, quota, deleted_at) values (${base + 5}, ${'e' + s}, ${hash}, ${'gone-' + s + '@test.local'}, 7000000, now())`
    await old.unsafe(`create table tokens (id bigserial primary key, user_id bigint, key varchar(128), status bigint default 1, name text, created_time bigint, accessed_time bigint, expired_time bigint default -1, remain_quota bigint default 0, unlimited_quota boolean, model_limits_enabled boolean, model_limits text, allow_ips text default '', used_quota bigint default 0, "group" text default '', deleted_at timestamptz)`)
    const kA = 'A'.repeat(40) + s, kB = 'B'.repeat(40) + s, kC = 'C'.repeat(40) + s, kD = 'D'.repeat(40) + s, kE = 'E'.repeat(40) + s, kF = 'F'.repeat(40) + s
    await old`insert into tokens (id, user_id, key, status, name, created_time, expired_time, unlimited_quota, "group", deleted_at) values
      (${base + 11}, ${base + 1}, ${kA}, 1, 'cc', 1756200000, -1, true, 'Claude专属', null),
      (${base + 12}, ${base + 1}, ${kB}, 1, '', 1756200000, -1, false, '', null),
      (${base + 13}, ${base + 1}, ${kC}, 1, 'old', 1756200000, 1700000000, true, 'Claude专属', null),
      (${base + 14}, ${base + 3}, ${kD}, 1, 'noemail', 1756200000, -1, true, 'Claude专属', null),
      (${base + 15}, ${base + 1}, ${kE}, 1, 'gone', 1756200000, -1, true, 'Claude专属', now()),
      (${base + 16}, ${base + 1}, ${kF}, 2, 'off', 1756200000, -1, true, 'Claude专属', null)`
    const groupMap = new Map([['Claude专属', 'claude']])
    await db.insert(users).values({ id: clashOwner, email: clashEmail })
    const dry = await migrateNewapi(old, { apply: false })
    assert.deepEqual([dry.users, dry.created, dry.usernameOnly, dry.emailTaken, dry.credited, dry.creditedMicroCny], [6, 6, 3, 1, 3, 30_000_000])
    assert.equal((await db.select().from(users).where(eq(users.newapiUserId, base + 1))).length, 0)
    const dryKeys = await migrateNewapiKeys(old, { apply: false, groupMap, migratableUserIds: new Set(dry.migratableIds) })
    assert.deepEqual([dryKeys.keys, dryKeys.created, dryKeys.active, dryKeys.disabled, dryKeys.noOwner, dryKeys.quotaLimitedDropped], [5, 5, 2, 3, 0, 1])
    assert.equal((await db.select().from(apiKeys).where(inArray(apiKeys.newapiTokenId, [base + 11, base + 12]))).length, 0)
    const run = await migrateNewapi(old, { apply: true })
    assert.equal(run.created, 6); assert.equal(run.credited, 3)
    const [ua] = await db.select().from(users).where(eq(users.newapiUserId, base + 1))
    const ua0 = () => ua.id
    assert.equal(ua.email, 'old-a-' + s + '@test.local'); assert.equal(ua.role, 'user'); assert.equal(ua.status, 'active')
    assert.equal(await verifyPassword('old-pass-123', ua.passwordHash), true); assert.equal(await verifyPassword('wrong-pass', ua.passwordHash), false)
    assert.equal(await getBalanceMicroCny(ua.id), 10_000_000)
    const [ub] = await db.select().from(users).where(eq(users.newapiUserId, base + 2))
    assert.equal(ub.status, 'suspended')
    assert.equal(await getBalanceMicroCny(clashOwner), 0)
    const [uc] = await db.select().from(users).where(eq(users.newapiUserId, base + 3))
    assert.ok(isPlaceholderEmail(uc.email)); assert.equal(displayName(uc), 'c' + s); assert.equal(await getBalanceMicroCny(uc.id), 18_000_000)
    const [ud] = await db.select().from(users).where(eq(users.newapiUserId, base + 4))
    assert.ok(isPlaceholderEmail(ud.email)); assert.equal(ud.username, 'd' + s)
    assert.equal((await findUserForLogin('c' + s))?.id, uc.id)
    assert.equal((await findUserForLogin('C' + s)), null)
    assert.equal((await findUserForLogin(' Old-A-' + s + '@TEST.local'))?.id, ua.id)
    assert.equal((await findUserForLogin('a' + s))?.id, ua.id)
    const [uf] = await db.select().from(users).where(eq(users.newapiUserId, base + 6))
    assert.equal(uf.email, 'f' + s + '@test.local'); assert.equal((await findUserForLogin('F' + s + '@Test.local'))?.id, uf.id)
    const [ux] = await db.select().from(users).where(eq(users.newapiUserId, base + 7))
    assert.equal((await findUserForLogin('x ' + s + '@y'))?.id, ux.id)
    const runKeys = await migrateNewapiKeys(old, { apply: true, groupMap, migratableUserIds: new Set() })
    assert.deepEqual([runKeys.created, runKeys.active, runKeys.disabled, runKeys.noOwner], [5, 2, 3, 0])
    const hdr = (h: Record<string, string>) => extractKey(new Headers(h))
    assert.equal(hdr({ authorization: 'Bearer sk-' + kA }), 'sk-' + kA)
    assert.equal(hdr({ 'x-api-key': 'sk-' + kA }), 'sk-' + kA)
    assert.equal(hdr({ authorization: 'Bearer ' + kA }), 'sk-' + kA)
    assert.equal(hdr({ 'x-api-key': 'junk', authorization: 'Bearer sk-' + kA }), 'sk-' + kA)
    assert.equal(hdr({ authorization: 'Bearer junk' }), null)
    const live = await findActiveKeyByHash(hashKey(hdr({ authorization: 'Bearer ' + kA })!))
    assert.equal(live?.user.id, ua0()); assert.equal(live?.key.productGroup, 'claude'); assert.equal(live?.key.name, 'cc')
    for (const k of [kB, kC, kF]) assert.equal(await findActiveKeyByHash(hashKey('sk-' + k)), null)
    const live2 = await findActiveKeyByHash(hashKey('sk-' + kD)); assert.equal(live2?.user.id, uc.id)
    const [unmapped] = await db.select().from(apiKeys).where(eq(apiKeys.newapiTokenId, base + 12))
    assert.equal(unmapped.productGroup, 'default'); assert.equal(unmapped.status, 'disabled'); assert.equal(unmapped.name, '老站密钥')
    const keysAgain = await migrateNewapiKeys(old, { apply: true, groupMap, migratableUserIds: new Set() })
    assert.deepEqual([keysAgain.created, keysAgain.existing], [0, 5])
    const again = await migrateNewapi(old, { apply: true })
    assert.equal(again.credited, 0); assert.equal(again.created, 0); assert.equal(again.existing, 6)
    assert.equal(await getBalanceMicroCny(ua.id), 10_000_000)
    // 未使用卡密：只迁未用、未删、未过期的；原卡号（大小写、空格不敏感）在新站兑换；幂等
    await old.unsafe(`create table redemptions (id bigserial primary key, user_id bigint, key char(32), status bigint default 1, name text, quota bigint default 100, created_time bigint, redeemed_time bigint, used_user_id bigint, deleted_at timestamptz, expired_time bigint default 0)`)
    await old`insert into redemptions (key, status, quota, expired_time, deleted_at) values
      (${cards[0]}, 1, 50000000, 0, null), (${cards[1]}, 1, 25000000, 0, null), (${cards[2]}, 1, 50000000, 1700000000, null),
      (${cards[3]}, 3, 50000000, 0, null), (${cards[4]}, 1, 50000000, 0, now())`
    const dryCards = await migrateNewapiCards(old, { apply: false })
    assert.deepEqual([dryCards.unused, dryCards.created, dryCards.invalid, dryCards.totalYuan], [2, 2, 0, '150.00'])
    const runCards = await migrateNewapiCards(old, { apply: true })
    assert.equal(runCards.created, 2)
    const r1 = await redeemCode(ua.id, ' ' + cards[0].toUpperCase().replace(/(.{8})/g, '$1 ') + ' ')
    assert.equal(r1.amountMicroCny, 100_000_000)
    await assert.rejects(redeemCode(ua.id, cards[0]), /已兑换过/)
    await assert.rejects(redeemCode(ua.id, cards[3]), /无效/)
    const cardsAgain = await migrateNewapiCards(old, { apply: true })
    assert.deepEqual([cardsAgain.created, cardsAgain.existing], [0, 2])
    console.log('newapi migration: dry run, quota→CNY 1:1, bcrypt login, username login + placeholder email, email-taken fallback, deleted skip, idempotent credit, legacy keys (hash, group map, expired/disabled, bare key), unused cards passed')
  } finally {
    const migrated = (await db.select({ id: users.id }).from(users).where(inArray(users.newapiUserId, [base + 1, base + 2, base + 3, base + 4, base + 5, base + 6, base + 7]))).map(r => r.id)
    const all = [...migrated, clashOwner]
    await db.delete(apiKeys).where(inArray(apiKeys.userId, all)); await db.delete(creditLedger).where(inArray(creditLedger.userId, all)); await db.delete(users).where(inArray(users.id, all))
    const codeRows = await db.select({ id: redeemCodes.id, batchId: redeemCodes.batchId }).from(redeemCodes).where(inArray(redeemCodes.codeHash, cards.map(c => hashCode(c))))
    if (codeRows.length) { await db.delete(redeemCodes).where(inArray(redeemCodes.id, codeRows.map(r => r.id))); await db.delete(redeemBatches).where(inArray(redeemBatches.id, [...new Set(codeRows.map(r => r.batchId))])) }
    await old.end(); await admin.unsafe('drop database if exists ' + fixture); await admin.end()
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
