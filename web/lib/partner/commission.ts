/**
 * 邀请佣金的记账。
 *   - 被邀请人按标准会员价付费；每笔消费结算后，直接邀请人得「可分配利润 × 该规格比例」，只有这一层。
 *   - 可分配利润 = 好友实付 − 进货价 − 手续费。比例按邀请人当时的等级取，存在 member_prices。
 *   - 只算好友用自己充值的钱付的部分（先花充值的钱）；充值本身、赠送、补偿、退回和佣金余额都不算。
 *   - 没有佣金的也记一行并写明原因，后台能查。
 * 发放在 settle.ts（每月 8 日），补退收回在 refund.ts。
 */
import { and, eq, ne, sql } from 'drizzle-orm'
import { db } from '../db'
import { users, creditLedger, commissions } from '../db/schema'
import type { CommissionLine } from '../db/schema-partner'
import { partnerEnabled, type Tier } from '../pricing/tiers'
import { feeBps, modelRates } from '../pricing/member-prices'
import { monthOf } from './month'

/** 标准会员满多少位有效好友才发佣金；页面文案都读这里。 */
export const UNLOCK_INVITEES = 10
export const VALID_SPEND_MICRO = 10_000_000

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Payer = { id: string; invitedBy: string | null; referralStatus: string }
/** 一个计费项：item 与 member_prices.variant 对应；金额为整笔的微元。 */
export type ChargeItem = { item: string; qty: number; revenue: number; cost: number }
export type NoCommission = 'failed' | 'gift' | 'no_rate' | 'no_profit' | 'cheat' | 'payer_tier' | 'inviter_channel' | 'inviter_off'

/** 充值总额与累计净消费。调用时已持有该用户的行锁。 */
async function paidTotals(tx: Tx, userId: string) {
  const [t] = await tx.select({
    topup: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}) filter (where ${creditLedger.type}='topup'),0)`,
    spent: sql<string>`coalesce(-sum(${creditLedger.deltaMicroCny}) filter (where ${creditLedger.type} in ('usage','refund')),0)`,
  }).from(creditLedger).where(eq(creditLedger.userId, userId))
  return { topup: Number(t.topup), spent: Number(t.spent) }
}

/** 各计费项的佣金。亏本的项不给佣金，总额不超过整笔利润。纯函数。 */
export function commissionLines(items: ChargeItem[], fee: number, bpsOf: (item: string) => number): { lines: CommissionLine[]; amount: number } {
  const lines = items.map(i => {
    const feeMicro = Math.round(i.revenue * fee / 10_000), bps = bpsOf(i.item)
    const profit = i.revenue - i.cost - feeMicro
    return { ...i, fee: feeMicro, bps, amount: profit > 0 ? Number(BigInt(profit) * BigInt(bps) / BigInt(10_000)) : 0 }
  })
  const profit = lines.reduce((s, l) => s + l.revenue - l.cost - l.fee, 0)
  return { lines, amount: Math.min(Math.max(0, profit), lines.reduce((s, l) => s + l.amount, 0)) }
}

/** 在结算事务内、消费流水写入之后调用（已持有付款人的行锁）。items 为空表示调用失败、钱已退回。 */
export async function recordCommission(tx: Tx, payer: Payer, charge: { requestId: string; modelId: string; paidTier: Tier; revenueMicroCny: number; items: ChargeItem[] }, now = new Date()) {
  if (!partnerEnabled() || !payer.invitedBy) return
  const revenue = charge.revenueMicroCny
  const [inviter] = await tx.select({ id: users.id, status: users.status, priceTier: users.priceTier }).from(users).where(eq(users.id, payer.invitedBy))
  if (!inviter) return
  const base = { requestId: charge.requestId, inviterId: inviter.id, inviteeId: payer.id, modelId: charge.modelId, revenueMicroCny: revenue, inviterTier: inviter.priceTier, period: monthOf(now), createdAt: now }
  const none = (reason: NoCommission, more: Partial<typeof commissions.$inferInsert> = {}) => tx.insert(commissions).values({ ...base, ...more, amountMicroCny: 0, status: 'none', reason }).onConflictDoNothing()
  if (revenue <= 0 || !charge.items.length) return none('failed')
  if (payer.referralStatus === 'blocked') return none('cheat')
  if (charge.paidTier !== 'standard') return none('payer_tier')
  if (inviter.status !== 'active') return none('inviter_off')
  if (inviter.priceTier === 'channel') return none('inviter_channel')
  const [rates, fee, { topup, spent }] = [await modelRates(charge.modelId, tx), await feeBps(tx), await paidTotals(tx, payer.id)]
  const { lines, amount: full } = commissionLines(charge.items, fee, item => (inviter.priceTier === 'agent' ? rates[item]?.agentBps : rates[item]?.standardBps) ?? 0)
  const paid = Math.min(revenue, Math.max(0, topup - (spent - revenue)))
  const amount = Number(BigInt(full) * BigInt(paid) / BigInt(revenue))
  const detail = { paidMicroCny: paid, costMicroCny: lines.reduce((s, l) => s + l.cost, 0), feeMicroCny: lines.reduce((s, l) => s + l.fee, 0), feeBps: fee, lines }
  if (amount <= 0) return none(paid <= 0 ? 'gift' : lines.every(l => l.bps === 0) ? 'no_rate' : 'no_profit', detail)
  await tx.insert(commissions).values({ ...base, ...detail, amountMicroCny: amount }).onConflictDoNothing()
}

/** 每个好友用自己充值的钱实际消费了多少，以及是否算有效好友。 */
export async function inviteesOf(inviterId: string, tx: Tx | typeof db = db) {
  const rows = await tx.select({
    id: users.id, email: users.email, username: users.username, createdAt: users.createdAt, referralStatus: users.referralStatus,
    topup: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}) filter (where ${creditLedger.type}='topup'),0)`,
    spent: sql<string>`coalesce(-sum(${creditLedger.deltaMicroCny}) filter (where ${creditLedger.type} in ('usage','refund')),0)`,
  }).from(users).leftJoin(creditLedger, eq(creditLedger.userId, users.id)).where(eq(users.invitedBy, inviterId)).groupBy(users.id).orderBy(sql`${users.createdAt} desc`)
  return rows.map(r => {
    const paidMicroCny = Math.max(0, Math.min(Number(r.topup), Number(r.spent)))
    return { id: r.id, email: r.email, username: r.username, createdAt: r.createdAt, referralStatus: r.referralStatus, paidMicroCny, valid: r.referralStatus === 'ok' && paidMicroCny >= VALID_SPEND_MICRO }
  })
}

/** 实得佣金（扣掉已收回的）。 */
export const netAmount = sql<string>`coalesce(sum(${commissions.amountMicroCny} - ${commissions.reversedMicroCny}),0)`
/** 某个月每个好友带来的佣金。 */
export async function commissionByInvitee(inviterId: string, period: string) {
  const rows = await db.select({ id: commissions.inviteeId, total: netAmount }).from(commissions).where(and(eq(commissions.inviterId, inviterId), eq(commissions.period, period), ne(commissions.status, 'none'))).groupBy(commissions.inviteeId)
  return new Map(rows.map(r => [r.id, Number(r.total)]))
}
