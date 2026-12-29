/** 运营后台总览：卡密算进已收现金和付费用户、营收含按张按秒并减补退、按北京时间分天、待办件数和对账页一致。运行：tsx --conditions=react-server ops/verify-ops-overview-db.ts */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import * as S from '../lib/db/schema'
import { business, dayStart, fundSafety, userStats } from '../lib/db/queries/ops'
import { navBadges, opsTodo } from '../lib/db/queries/ops-todo'
import { listUnitReviews } from '../lib/billing/unit'

async function main() {
  // 北京时间 12 月 29 日 07:59 属于 29 日；UTC 还在 28 日
  assert.equal(dayStart(0, Date.parse('2026-12-28T23:59:00Z')).toISOString(), '2026-12-28T16:00:00.000Z')
  assert.equal(dayStart(0, Date.parse('2026-12-28T15:59:00Z')).toISOString(), '2026-12-27T16:00:00.000Z')
  assert.equal(dayStart(30, Date.parse('2026-12-28T23:59:00Z')).toISOString(), '2026-11-28T16:00:00.000Z')

  const read = async () => ({ f: await fundSafety(), u: await userStats(), t: await business(0), m: await business(30), todo: await opsTodo() })
  const before = await read(), s = randomUUID().slice(0, 8)
  const [a, b, c] = await db.insert(S.users).values(['a', 'b', 'c'].map(n => ({ email: `overview-${n}-${s}@test.local` }))).returning()
  const ids = [a.id, b.id, c.id]
  try {
    // a：兑换两张卡密，又在线付过款（只算一个人）；b：只有老站余额和手动发放；c：订单没付成
    await db.insert(S.creditLedger).values([
      { userId: a.id, deltaMicroCny: 50_000_000, type: 'topup', refType: 'redeem_code', refId: randomUUID() },
      { userId: a.id, deltaMicroCny: 20_000_000, type: 'topup', refType: 'redeem_code', refId: randomUUID() },
      { userId: a.id, deltaMicroCny: 10_000_000, type: 'topup', refType: 'order', refId: randomUUID() },
      { userId: a.id, deltaMicroCny: -3_000_000, type: 'usage' },
      { userId: b.id, deltaMicroCny: 7_000_000, type: 'adjustment', refType: 'newapi_migration', refId: 'overview-' + s },
      { userId: b.id, deltaMicroCny: 2_000_000, type: 'adjustment', refType: 'manual_grant' },
    ])
    await db.insert(S.orders).values([{ userId: a.id, provider: 'fixture', externalId: 'p-' + s, amountFen: 1000, creditsMicroCny: 10_000_000, status: 'paid' }, { userId: c.id, provider: 'fixture', externalId: 'n-' + s, amountFen: 9900, creditsMicroCny: 99_000_000, status: 'pending' }])
    const unit = (over: Partial<typeof S.unitCharges.$inferInsert>) => ({ requestId: randomUUID(), userId: a.id, keyId: randomUUID(), modelId: 'overview-' + s, version: 1, variant: '标准', units: 2, heldMicroCny: 400_000, ...over })
    const paid = unit({ status: 'settled', revenueMicroCny: 400_000, costMicroCny: 100_000 }), waiting = unit({ status: 'review', reason: '超时' })
    const old = new Date(dayStart(0).getTime() - 1000)
    await db.insert(S.unitCharges).values([paid, waiting, unit({ status: 'refunded', revenueMicroCny: 0, costMicroCny: 0 }), unit({ status: 'pending' }), unit({ status: 'settled', revenueMicroCny: 1_000_000, costMicroCny: 600_000, createdAt: old })])
    const zero = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }
    await db.insert(S.usageCharges).values({ requestId: randomUUID(), userId: a.id, keyId: randomUUID(), modelId: 'overview-' + s, priceVersion: 1, snapshot: {} as typeof S.usageCharges.$inferInsert.snapshot, tokens: zero, revenueMicroCny: 2_000_000, costMicroCny: 500_000 })
    await db.insert(S.chargeRefunds).values({ requestId: paid.requestId, userId: a.id, amountMicroCny: 150_000, reason: 'x', actorId: a.id })
    await db.update(S.users).set({ referralStatus: 'flagged' }).where(eq(S.users.id, c.id))
    await db.insert(S.withdrawals).values({ userId: a.id, amountMicroCny: 1, method: 'alipay', account: 'x', payee: 'x' })
    await db.insert(S.tierApplications).values({ userId: b.id, tier: 'agent', contact: 'x', detail: 'x' })

    const now = await read(), d = (f: (x: typeof now) => number) => f(now) - f(before)
    assert.deepEqual([d(x => x.f.cardMicro), d(x => x.f.orderMicro), d(x => x.f.cashMicro)], [70_000_000, 10_000_000, 80_000_000])
    assert.deepEqual([d(x => x.f.migratedMicro), d(x => x.f.grantedMicro)], [7_000_000, 2_000_000])
    assert.equal(now.f.disposableMicro, now.f.cashMicro - now.f.owedMicro)
    assert.deepEqual([d(x => x.u.total), d(x => x.u.paying)], [3, 1])
    assert.deepEqual([d(x => x.t.requests), d(x => x.t.revenue), d(x => x.t.cost)], [2, 2_250_000, 600_000])
    assert.deepEqual([d(x => x.m.requests), d(x => x.m.revenue), d(x => x.m.cost)], [3, 3_250_000, 1_200_000]) // 昨天那笔只进 30 日
    assert.deepEqual([d(x => x.todo.unitReviews), d(x => x.todo.tokenReviews), d(x => x.todo.payouts), d(x => x.todo.applications), d(x => x.todo.flagged)], [1, 0, 1, 1, 1])
    const badge = navBadges(now.todo)
    assert.equal(badge['/ops-2f8a/reviews'], now.todo.tokenReviews + now.todo.unitReviews); assert.equal(badge['/ops-2f8a/partners'], now.todo.payouts + now.todo.applications + now.todo.flagged)
    const listed = (await listUnitReviews()).find(r => r.requestId === waiting.requestId)!
    assert.equal(listed.user!.email, a.email); assert.equal(listed.unit, null) // 模型删了也要能处理
    console.log('运营后台总览：卡密收款、付费用户、营收、待办件数 通过')
  } finally {
    for (const t of [S.creditLedger, S.orders, S.unitCharges, S.usageCharges, S.chargeRefunds, S.withdrawals, S.tierApplications]) await db.delete(t).where(inArray(t.userId, ids))
    await db.delete(S.users).where(inArray(S.users.id, ids))
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
