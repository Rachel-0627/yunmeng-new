/**
 * 运营指标查询 —— 只给 /ops-2f8a 用。
 *
 * ⚠️ 最重要的一个数是「可支配现金」:
 *      可支配现金 = 已收到的钱 − 用户还没消耗的余额
 *    用户充的钱在他花完之前**不是你的**。动它就是资不抵债。
 */
import { and, eq, gte, sql } from 'drizzle-orm'
import { union } from 'drizzle-orm/pg-core'
import { db } from '../index'
import { chargeRefunds, creditLedger, orders, unitCharges, usageCharges, users } from '../schema'

const n = (v: unknown) => Number(v ?? 0)

/** 用户付过的钱：在线支付的订单 + 已兑换的卡密（按面额）。 */
const paidOrder = sql`${orders.status} = 'paid' and ${orders.currency} = 'CNY'`
const cardTopup = sql`${creditLedger.type} = 'topup' and ${creditLedger.refType} = 'redeem_code'`

export async function fundSafety() {
  const [[cash], [ledger]] = await Promise.all([
    db.select({ fen: sql<string>`coalesce(sum(${orders.amountFen}),0)` }).from(orders).where(paidOrder),
    db.select({
      // 用户未消耗余额 = 全部流水求和(充值为正,消费为负)
      owed: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}),0)`,
      cards: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}) filter (where ${cardTopup}),0)`,
      migrated: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}) filter (where ${creditLedger.refType} in ('newapi_migration','legacy_migration')),0)`,
      granted: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}) filter (where ${creditLedger.refType} = 'manual_grant'),0)`,
    }).from(creditLedger),
  ])
  const orderMicro = n(cash?.fen) * 10_000 // 1 fen = 10000 micro CNY
  const cardMicro = n(ledger?.cards), cashMicro = orderMicro + cardMicro
  const owedMicro = Math.max(0, n(ledger?.owed))
  return { orderMicro, cardMicro, cashMicro, owedMicro, disposableMicro: cashMicro - owedMicro, migratedMicro: n(ledger?.migrated), grantedMicro: n(ledger?.granted) }
}

/** 北京时间 days 天前的 0 点；0 表示今天 0 点。 */
export const dayStart = (days: number, now = Date.now()) => new Date(Math.floor((now + 8 * 3600_000) / 86_400_000 - days) * 86_400_000 - 8 * 3600_000)

/** 经营数据：按 Token 和按张、按秒的消费都算，减去补退。days=0 表示今天（北京时间）。 */
export async function business(days: number) {
  const since = dayStart(days)
  const [[token], [unit], [back]] = await Promise.all([
    db.select({ requests: sql<string>`count(*)`, revenue: sql<string>`coalesce(sum(${usageCharges.revenueMicroCny}),0)`, cost: sql<string>`coalesce(sum(${usageCharges.costMicroCny}),0)` }).from(usageCharges).where(gte(usageCharges.createdAt, since)),
    db.select({ requests: sql<string>`count(*)`, revenue: sql<string>`coalesce(sum(${unitCharges.revenueMicroCny}),0)`, cost: sql<string>`coalesce(sum(${unitCharges.costMicroCny}),0)` }).from(unitCharges).where(and(eq(unitCharges.status, 'settled'), gte(unitCharges.createdAt, since))),
    db.select({ total: sql<string>`coalesce(sum(${chargeRefunds.amountMicroCny}),0)` }).from(chargeRefunds).where(gte(chargeRefunds.createdAt, since)),
  ])
  const revenue = n(token?.revenue) + n(unit?.revenue) - n(back?.total)
  const cost = n(token?.cost) + n(unit?.cost)
  return {
    requests: n(token?.requests) + n(unit?.requests),
    revenue,
    cost,
    grossMicro: revenue - cost,
    grossPct: revenue > 0 ? ((revenue - cost) / revenue) * 100 : 0,
  }
}

export async function userStats() {
  const [[total], paying, [new7d]] = await Promise.all([
    db.select({ n: sql<string>`count(*)` }).from(users),
    // 在线付过款或兑换过卡密的人，同一个人只算一次
    union(db.select({ id: orders.userId }).from(orders).where(paidOrder), db.select({ id: creditLedger.userId }).from(creditLedger).where(cardTopup)),
    db.select({ n: sql<string>`count(*)` }).from(users).where(sql`${users.createdAt} >= now() - interval '7 days'`),
  ])
  const t = n(total?.n), p = paying.length
  return { total: t, paying: p, new7d: n(new7d?.n), conversionPct: t > 0 ? (p / t) * 100 : 0 }
}

/** 订单状态分布 —— 拒付率要等支付商接通才有真数据 */
export async function orderStats() {
  const rows = await db
    .select({ status: orders.status, n: sql<string>`count(*)`, fen: sql<string>`coalesce(sum(${orders.amountFen}),0)` })
    .from(orders)
    .where(sql`${orders.currency} = 'CNY'`)
    .groupBy(orders.status)
  return rows.map((r) => ({ status: r.status, count: n(r.n), fen: n(r.fen) }))
}
