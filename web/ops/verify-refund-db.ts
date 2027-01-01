/**
 * 补退验收（零外网，直接走真实账本）：部分退、退完、防重复、并发、权限、按张计费、查找和记录；补退不再牵动佣金。
 * 运行：tsx --conditions=react-server ops/verify-refund-db.ts
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'

async function main() {
  const { db } = await import('../lib/db')
  const S = await import('../lib/db/schema')
  const R = await import('../lib/billing/refund')
  const Q = await import('../lib/db/queries/ops-refunds')
  const { getBalanceMicroCny } = await import('../lib/credits')
  const s = randomUUID().slice(0, 8), modelId = 'refund-' + s
  const [admin, user, other] = await db.insert(S.users).values([{ email: `refund-admin-${s}@test.local`, role: 'admin' }, { email: `refund-user-${s}@test.local` }, { email: `refund-other-${s}@test.local` }]).returning()
  const ids = [admin.id, user.id, other.id]
  try {
    const token = async (revenueMicroCny: number) => { const requestId = randomUUID(); await db.insert(S.usageCharges).values({ requestId, userId: user.id, keyId: randomUUID(), modelId, priceVersion: 1, snapshot: {} as typeof S.usageCharges.$inferInsert.snapshot, tokens: { input: 20_000, output: 5, cacheRead: 0, cacheWrite: 0 }, revenueMicroCny, costMicroCny: 1 }); return requestId }
    const unit = async (over: Partial<typeof S.unitCharges.$inferInsert>) => { const requestId = randomUUID(); await db.insert(S.unitCharges).values({ requestId, userId: user.id, keyId: randomUUID(), modelId, version: 1, variant: '标准', units: 2, heldMicroCny: 400_000, ...over }); return requestId }
    const t1 = await token(10_000_000), t2 = await token(10_000_000), u1 = await unit({ status: 'settled', revenueMicroCny: 400_000, costMicroCny: 1 }), u2 = await unit({ status: 'refunded', revenueMicroCny: 0, costMicroCny: 0 })
    // 以前的佣金记录留着，补退不会改它
    await db.insert(S.commissions).values({ requestId: t1, inviterId: other.id, inviteeId: user.id, modelId, revenueMicroCny: 10_000_000, paidMicroCny: 10_000_000, costMicroCny: 1, feeMicroCny: 0, feeBps: 0, inviterTier: 'standard', lines: [], amountMicroCny: 1_000_000, status: 'pending', period: '2026-12' })
    const make = (requestId: string, amountMicroCny: number, expectedRefunded: number, reason = '上游多算了用量', actorId = admin.id) => R.createRefund({ requestId, amountMicroCny, expectedRefunded, reason, actorId })

    await assert.rejects(() => make(t1, 1, 0, 'x', user.id), /未授权/); await assert.rejects(() => make(t1, 1, 0, ' '), /为什么/)
    for (const n of [0, -1, 1.5]) await assert.rejects(() => make(t1, n, 0), /请填写要退的金额/)
    await assert.rejects(() => make(t1, 10_000_001, 0), /最多还能退 ¥10/); await assert.rejects(() => R.previewRefund(randomUUID(), 1), /找不到/); await assert.rejects(() => R.previewRefund(u2, 1), /没有扣过钱/)
    assert.equal(await getBalanceMicroCny(user.id), 0)

    const p = await R.previewRefund(t1, 4_000_000); assert.deepEqual([p.amountMicroCny, p.refundedMicroCny], [4_000_000, 0]); assert.equal(await getBalanceMicroCny(user.id), 0)
    const r = await make(t1, 4_000_000, 0); assert.equal(await getBalanceMicroCny(user.id), 4_000_000); assert.equal(r.clawbackMicroCny, 0)
    await assert.rejects(() => make(t1, 4_000_000, 0), /刚刚有过/) // 连点
    await make(t1, 6_000_000, 4_000_000); await assert.rejects(() => make(t1, 1, 10_000_000), /全部退过/); assert.equal(await getBalanceMicroCny(user.id), 10_000_000)
    const both = await Promise.allSettled([1, 2].map(() => make(t2, 6_000_000, 0))); assert.equal(both.filter(x => x.status === 'fulfilled').length, 1); assert.equal(await getBalanceMicroCny(user.id), 16_000_000)
    await make(u1, 400_000, 0); assert.equal(await getBalanceMicroCny(user.id), 16_400_000)

    const [c] = await db.select().from(S.commissions).where(eq(S.commissions.requestId, t1)); assert.deepEqual([c.amountMicroCny, c.reversedMicroCny, c.status], [1_000_000, 0, 'pending']); assert.equal(await getBalanceMicroCny(other.id), 0)
    const byMail = await Q.findCharges(user.email); assert.deepEqual(byMail.charges.map(x => [x.requestId, x.refundedMicroCny]).sort(), [[t1, 10_000_000], [t2, 6_000_000], [u1, 400_000]].sort())
    assert.equal((await Q.findCharges(t2)).charges[0].detail, '输入 2 万、输出 5 token'); assert.match((await Q.findCharges(randomUUID())).note!, /找不到/); assert.match((await Q.findCharges(`refund-%${s}`)).note!, /没有找到/)
    const history = (await Q.refundHistory()).filter(h => h.u.id === user.id); assert.equal(history.length, 4); assert.ok(history.every(h => h.charge?.model === modelId && h.actor?.email === admin.email))
    console.log('补退：部分退、退完、防重复、并发、权限、按张计费、记录 通过')
  } finally {
    await db.delete(S.commissions).where(eq(S.commissions.inviteeId, user.id))
    for (const t of [S.chargeRefunds, S.creditLedger, S.usageCharges, S.unitCharges]) await db.delete(t).where(inArray(t.userId, ids))
    await db.delete(S.users).where(inArray(S.users.id, ids))
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
