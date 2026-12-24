/**
 * 邀请返佣的记账：
 *   - 被邀请人一律按标准售价付费；他每次实际消费，直接邀请人拿「标准售价 − 代理价」的差价，只有这一层。
 *   - 只算被邀请人用自己充值的钱付的部分；赠送、补偿和佣金余额消费的部分不返。
 *   - 佣金不超过这笔的毛利，任何情况下不倒贴。
 *   - 邀请人是渠道、被停用，或邀请关系被判定作弊时不返。
 * 每笔佣金冻结 7 天；普通用户还要有 3 个有效好友（每人实际消费满 ¥10）才解锁，代理不受此限。
 * 解锁后合并成一条 commission 流水进余额。流水只追加。
 */
import { randomUUID } from 'node:crypto'
import { and, eq, inArray, lte, sql } from 'drizzle-orm'
import { db } from '../db'
import { users, creditLedger, commissions } from '../db/schema'
import { partnerEnabled } from '../pricing/tiers'

export const HOLD_DAYS = 7
export const UNLOCK_INVITEES = 3
export const VALID_SPEND_MICRO = 10_000_000

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Payer = { id: string; priceTier: string; invitedBy: string | null; referralStatus: string }

/** 这个用户的消费是否会给别人产生佣金。没有邀请人时不查库。 */
export async function commissionInviter(tx: Tx, payer: Payer): Promise<string | null> {
  if (!partnerEnabled() || !payer.invitedBy || payer.priceTier !== 'standard' || payer.referralStatus === 'blocked') return null
  const [inviter] = await tx.select({ id: users.id, status: users.status, priceTier: users.priceTier }).from(users).where(eq(users.id, payer.invitedBy))
  return inviter && inviter.status === 'active' && inviter.priceTier !== 'channel' ? inviter.id : null
}

/** 充值总额与累计净消费。调用时已持有该用户的行锁。 */
async function paidTotals(tx: Tx, userId: string) {
  const [t] = await tx.select({
    topup: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}) filter (where ${creditLedger.type}='topup'),0)`,
    spent: sql<string>`coalesce(-sum(${creditLedger.deltaMicroCny}) filter (where ${creditLedger.type} in ('usage','refund')),0)`,
  }).from(creditLedger).where(eq(creditLedger.userId, userId))
  return { topup: Number(t.topup), spent: Number(t.spent) }
}

/** 在结算事务内、消费流水写入之后调用。agentAmount 为同样用量按代理价的金额。 */
export async function recordCommission(tx: Tx, payer: Payer, charge: { requestId: string; modelId: string; revenueMicroCny: number; costMicroCny: number; agentMicroCny: number }) {
  const { revenueMicroCny: revenue, costMicroCny: cost } = charge
  const spread = Math.min(revenue - charge.agentMicroCny, revenue - cost)
  if (spread <= 0) return
  const inviterId = await commissionInviter(tx, payer)
  if (!inviterId) return
  const { topup, spent } = await paidTotals(tx, payer.id)
  const paid = Math.min(revenue, Math.max(0, topup - (spent - revenue)))
  const amount = Number(BigInt(spread) * BigInt(paid) / BigInt(revenue))
  if (amount <= 0) return
  await tx.insert(commissions).values({ requestId: charge.requestId, inviterId, inviteeId: payer.id, modelId: charge.modelId, revenueMicroCny: revenue, amountMicroCny: amount }).onConflictDoNothing()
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
export async function commissionUnlocked(user: { id: string; priceTier: string }, tx: Tx | typeof db = db) {
  if (user.priceTier !== 'standard') return true
  return (await inviteesOf(user.id, tx)).filter(i => i.valid).length >= UNLOCK_INVITEES
}

/** 把已过冻结期、已解锁的佣金转入余额。可重复调用，每笔只入账一次。返回本次入账金额。 */
export async function releaseCommissions(inviterId: string, now = new Date()): Promise<number> {
  if (!partnerEnabled()) return 0
  return db.transaction(async tx => {
    const [user] = await tx.select().from(users).where(eq(users.id, inviterId)).for('update')
    if (!user || user.status !== 'active') return 0
    const ready = await tx.select({ requestId: commissions.requestId, amount: commissions.amountMicroCny }).from(commissions)
      .innerJoin(users, eq(users.id, commissions.inviteeId))
      .where(and(eq(commissions.inviterId, inviterId), eq(commissions.status, 'pending'), eq(users.referralStatus, 'ok'), lte(commissions.createdAt, new Date(now.getTime() - HOLD_DAYS * 86400_000))))
      .limit(5000)
    if (!ready.length || !(await commissionUnlocked(user, tx))) return 0
    const releaseId = randomUUID(), total = ready.reduce((s, r) => s + r.amount, 0)
    await tx.update(commissions).set({ status: 'credited', releaseId }).where(inArray(commissions.requestId, ready.map(r => r.requestId)))
    await tx.insert(creditLedger).values({ userId: inviterId, deltaMicroCny: total, type: 'commission', refType: 'commission_release', refId: releaseId, note: '邀请佣金 ' + ready.length + ' 笔' })
    return total
  })
}
/** 定时任务：给所有有到期佣金的人入账。 */
export async function releaseAllCommissions() {
  const rows = await db.selectDistinct({ id: commissions.inviterId }).from(commissions).where(and(eq(commissions.status, 'pending'), lte(commissions.createdAt, new Date(Date.now() - HOLD_DAYS * 86400_000))))
  let credited = 0
  for (const r of rows) credited += await releaseCommissions(r.id)
  return { inviters: rows.length, credited }
}

export async function commissionTotals(inviterId: string) {
  const rows = await db.select({ status: commissions.status, total: sql<string>`sum(${commissions.amountMicroCny})` }).from(commissions).where(eq(commissions.inviterId, inviterId)).groupBy(commissions.status)
  const of = (s: string) => Number(rows.find(r => r.status === s)?.total ?? 0)
  return { pending: of('pending'), credited: of('credited') }
}
export async function commissionByInvitee(inviterId: string) {
  const rows = await db.select({ id: commissions.inviteeId, total: sql<string>`sum(${commissions.amountMicroCny})` }).from(commissions).where(and(eq(commissions.inviterId, inviterId), inArray(commissions.status, ['pending', 'credited']))).groupBy(commissions.inviteeId)
  return new Map(rows.map(r => [r.id, Number(r.total)]))
}
