/**
 * 每月结算：北京时间每月 8 日起，把上个月及以前还没发的佣金合成一笔进邀请人余额。
 * 每个人每个月最多结算一次；整个月跑完写 settlement_runs，中途失败下次接着跑，不会重复发。
 * 不能发的（好友不够、被暂停、账号停用、邀请可疑）留着，等满足条件后的下一个结算日。
 * 以前补退要收回的佣金先从这次扣，不够的留到下次，不动对方自己充值的钱。
 */
import { and, asc, desc, eq, gt, lte, sql } from 'drizzle-orm'
import { db } from '../db'
import { users, creditLedger, commissions, commissionSettlements, settlementRuns, chargeRefunds } from '../db/schema'
import { logger } from '../logger'
import { inviteesOf, netAmount, UNLOCK_INVITEES, type Tx } from './commission'
import { assertAdmin } from '../auth/assert-admin'
import { partnerEnabled } from './rates'
import { duePeriod, monthOf, monthText } from './month'

export type HoldReason = 'locked' | 'paused' | 'inactive'
type Inviter = { id: string; status: string; commissionPausedAt: Date | null }
/** 这个人的佣金现在为什么不能发；能发返回 null。要满 UNLOCK_INVITEES 位有效好友。 */
export async function holdReason(user: Inviter, tx: Tx | typeof db = db): Promise<HoldReason | null> {
  if (user.status !== 'active') return 'inactive'
  if (user.commissionPausedAt) return 'paused'
  return (await inviteesOf(user.id, tx)).filter(i => i.valid).length >= UNLOCK_INVITEES ? null : 'locked'
}

/** 某人还没发的佣金；through 为空表示不限月份。 */
export async function pendingOf(inviterId: string, through: string | null, tx: Tx | typeof db = db) {
  const rows = await tx.select({ status: users.referralStatus, total: netAmount }).from(commissions).innerJoin(users, eq(users.id, commissions.inviteeId))
    .where(and(eq(commissions.inviterId, inviterId), eq(commissions.status, 'pending'), through ? lte(commissions.period, through) : undefined)).groupBy(users.referralStatus)
  const ok = Number(rows.find(r => r.status === 'ok')?.total ?? 0), all = rows.reduce((s, r) => s + Number(r.total), 0)
  return { ok, flagged: all - ok }
}
/** 还没从佣金里扣完的补退。 */
export async function debtOf(inviterId: string, tx: Tx | typeof db = db) {
  const [d] = await tx.select({ total: sql<string>`coalesce(sum(${chargeRefunds.clawbackLeftMicroCny}),0)` }).from(chargeRefunds).where(eq(chargeRefunds.inviterId, inviterId))
  return Number(d.total)
}

export async function settleInviter(inviterId: string, period: string) {
  return db.transaction(async tx => {
    // 与补退、判定作弊共用这把锁
    const [user] = await tx.select().from(users).where(eq(users.id, inviterId)).for('update')
    if (!user) return null
    const [done] = await tx.select({ id: commissionSettlements.id }).from(commissionSettlements).where(and(eq(commissionSettlements.inviterId, inviterId), eq(commissionSettlements.period, period)))
    if (done) return null
    const { ok, flagged } = await pendingOf(inviterId, period, tx)
    if (ok + flagged <= 0) return null
    const reason = await holdReason(user, tx)
    if (reason || ok <= 0) {
      const [row] = await tx.insert(commissionSettlements).values({ inviterId, period, grossMicroCny: ok + flagged, paidMicroCny: 0, heldMicroCny: ok + flagged, heldReason: reason ?? 'flagged' }).returning()
      return row
    }
    let left = ok
    const debts = await tx.select().from(chargeRefunds).where(and(eq(chargeRefunds.inviterId, inviterId), gt(chargeRefunds.clawbackLeftMicroCny, 0))).orderBy(asc(chargeRefunds.createdAt)).for('update')
    for (const d of debts) {
      const take = Math.min(left, d.clawbackLeftMicroCny)
      if (take <= 0) break
      left -= take
      await tx.update(chargeRefunds).set({ clawbackLeftMicroCny: d.clawbackLeftMicroCny - take, clawbackPeriod: period }).where(eq(chargeRefunds.id, d.id))
    }
    const [row] = await tx.insert(commissionSettlements).values({ inviterId, period, grossMicroCny: ok + flagged, clawbackMicroCny: ok - left, paidMicroCny: left, heldMicroCny: flagged, heldReason: flagged ? 'flagged' : null }).returning()
    await tx.update(commissions).set({ status: 'credited', releaseId: row.id }).where(and(eq(commissions.inviterId, inviterId), eq(commissions.status, 'pending'), lte(commissions.period, period), sql`${commissions.inviteeId} in (select u.id from users u where u.invited_by = ${inviterId} and u.referral_status = 'ok')`))
    if (left > 0) await tx.insert(creditLedger).values({ userId: inviterId, deltaMicroCny: left, type: 'commission', refType: 'commission_release', refId: row.id, note: monthText(period) + '邀请佣金' })
    return row
  })
}

/** 到结算日就结算；没到或已经跑完则什么都不做。由定时任务反复调用。 */
export async function settleDue(now = new Date()) {
  if (!partnerEnabled()) return { period: null, people: 0, paid: 0 }
  const period = duePeriod(now)
  const [finished] = await db.select().from(settlementRuns).where(eq(settlementRuns.period, period))
  if (finished) return { period, people: 0, paid: 0 }
  const rows = await db.selectDistinct({ id: commissions.inviterId }).from(commissions).where(and(eq(commissions.status, 'pending'), lte(commissions.period, period)))
  let people = 0, paid = 0, failed = 0
  for (const r of rows) {
    try { const s = await settleInviter(r.id, period); if (s) { people++; paid += s.paidMicroCny } } catch (e) { failed++; logger.error('佣金结算失败，下次重试', { inviterId: r.id, period, detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown' }) }
  }
  if (failed) throw new Error(period + ' 有 ' + failed + ' 人结算失败')
  await db.insert(settlementRuns).values({ period }).onConflictDoNothing()
  if (people) logger.info('佣金结算完成', { period, people, paid })
  return { period, people, paid }
}

/** 暂停或恢复给某个邀请人发放佣金；佣金照常记账。 */
export async function setCommissionPaused(userId: string, paused: boolean, actorId: string) {
  return db.transaction(async tx => {
    await assertAdmin(tx, actorId)
    await tx.update(users).set({ commissionPausedAt: paused ? new Date() : null }).where(eq(users.id, userId))
  })
}

/** 用户自己的佣金概况。 */
export async function commissionSummary(userId: string, now = new Date()) {
  const month = monthOf(now)
  const [[m], settlements, months] = await Promise.all([
    db.select({ total: netAmount }).from(commissions).where(and(eq(commissions.inviterId, userId), eq(commissions.period, month))),
    db.select().from(commissionSettlements).where(eq(commissionSettlements.inviterId, userId)).orderBy(desc(commissionSettlements.period)).limit(24),
    db.select({ period: commissions.period, total: netAmount }).from(commissions).where(and(eq(commissions.inviterId, userId), eq(commissions.status, 'pending'))).groupBy(commissions.period).orderBy(desc(commissions.period)),
  ])
  return { month, monthTotal: Number(m.total), last: settlements.find(s => s.paidMicroCny > 0) ?? null, settlements, pending: months.map(x => ({ period: x.period, total: Number(x.total) })) }
}
