/** 3C 卡密验收：格式与哈希、生成、并发重复兑换只成功一次、过期、作废、仅管理员可生成。 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import { users, creditLedger } from '../lib/db/schema'
import { redeemBatches, redeemCodes } from '../lib/db/schema-redeem'
import { generateCode, hashCode, normalizeCode, yuanToMicro, createBatch, redeemCode, voidBatch, batchSummaries } from '../lib/billing/redeem'
import { getBalanceMicroCny } from '../lib/credits'
async function main() {
  const code = generateCode()
  assert.match(code, /^YM-[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/)
  assert.equal(hashCode(code), hashCode(code.toLowerCase().replace(/-/g, ' ')))
  assert.equal(normalizeCode('ym-o1il-0000-0000-0000'), '0111000000000000')
  assert.throws(() => hashCode('YM-123'), /格式/)
  assert.equal(yuanToMicro('50'), 50_000_000); assert.equal(yuanToMicro('0.01'), 10_000); assert.throws(() => yuanToMicro('0')); assert.throws(() => yuanToMicro('1.001'))
  assert.equal(new Set(Array.from({ length: 2000 }, generateCode)).size, 2000)
  const s = randomUUID().slice(0, 8)
  const [admin] = await db.insert(users).values({ email: 'card-admin-' + s + '@test.local', role: 'admin' }).returning()
  const [u1] = await db.insert(users).values({ email: 'card-u1-' + s + '@test.local' }).returning()
  const [u2] = await db.insert(users).values({ email: 'card-u2-' + s + '@test.local' }).returning()
  const batchIds: string[] = []
  try {
    await assert.rejects(() => createBatch({ amountYuan: '10', count: 1, note: '', expiresAt: null, actorId: u1.id }), /未授权/)
    const a = await createBatch({ amountYuan: '50.5', count: 3, note: 'test', expiresAt: null, actorId: admin.id }); batchIds.push(a.batch.id)
    const stored = await db.select().from(redeemCodes).where(eq(redeemCodes.batchId, a.batch.id))
    assert.equal(stored.length, 3); assert.ok(stored.every(r => !a.codes.some(c => r.codeHash.includes(c.replace(/-/g, '')))))
    // 并发兑换同一张：只成功一次
    const race = await Promise.allSettled([redeemCode(u1.id, a.codes[0]), redeemCode(u2.id, a.codes[0]), redeemCode(u1.id, a.codes[0])])
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1)
    const winner = (await getBalanceMicroCny(u1.id)) === 50_500_000 ? u1 : u2
    assert.equal((await getBalanceMicroCny(u1.id)) + (await getBalanceMicroCny(u2.id)), 50_500_000)
    await assert.rejects(() => redeemCode(winner.id, a.codes[0]), /已兑换过/)
    await assert.rejects(() => redeemCode(u1.id, 'YM-0000-0000-0000-0000'), /无效/)
    // 作废后不可兑换
    assert.equal(await voidBatch(a.batch.id, admin.id), 2)
    await assert.rejects(() => redeemCode(u1.id, a.codes[1]), /无效/)
    // 过期
    const b = await createBatch({ amountYuan: '1', count: 1, note: '', expiresAt: new Date(Date.now() + 60_000), actorId: admin.id }); batchIds.push(b.batch.id)
    await db.update(redeemCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(redeemCodes.batchId, b.batch.id))
    await assert.rejects(() => redeemCode(u1.id, b.codes[0]), /过期/)
    const sum = (await batchSummaries()).find(x => x.id === a.batch.id)!
    assert.equal(sum.redeemed, 1); assert.equal(sum.voided, 2)
    const [ledger] = await db.select().from(creditLedger).where(eq(creditLedger.userId, winner.id))
    assert.equal(ledger.type, 'topup'); assert.equal(ledger.refType, 'redeem_code')
    console.log('3C redeem codes: format/hash, admin-only batch, concurrent single redemption, void, expiry and ledger passed')
  } finally {
    await db.delete(creditLedger).where(inArray(creditLedger.userId, [u1.id, u2.id]))
    if (batchIds.length) { await db.delete(redeemCodes).where(inArray(redeemCodes.batchId, batchIds)); await db.delete(redeemBatches).where(inArray(redeemBatches.id, batchIds)) }
    await db.delete(users).where(inArray(users.id, [admin.id, u1.id, u2.id]))
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
