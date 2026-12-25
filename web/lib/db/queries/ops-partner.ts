/** 后台「会员与佣金」五页的查询。 */
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '../index'
import { users, commissions, withdrawals, tierApplications, commissionSettlements, settlementRuns, chargeRefunds, creditLedger, unitModels, unitCharges, usageCharges } from '../schema'
import { displayName } from '../../auth/identity'
import { parseMemberNo } from '../../auth/member-no'
import { netAmount } from '../../partner/commission'
import { debtOf, holdReason } from '../../partner/settle'
import { listCharges, tokenDetail, unitDetail, type Charge } from '../../partner/refund'
import { duePeriod, monthOf, payDate, shiftMonth } from '../../partner/month'
import { TOKEN_LABEL } from '../../pricing/member-types'
import type { Tier } from '../../pricing/tiers'

const who = { id: users.id, email: users.email, username: users.username, memberNo: users.memberNo }
export type Who = { id: string; email: string; username: string | null; memberNo: string | null }
const inviter = alias(users, 'inviter'), actor = alias(users, 'actor')
const spentSql = sql<string>`coalesce((select -sum(l.delta_micro_cny) from credit_ledger l where l.user_id = users.id and l.type in ('usage','refund')),0)`
/** 按会员编号、邮箱或用户名找人；没填则不筛选。 */
export function matchUser(q: string): SQL | undefined {
  if (!q) return undefined
  const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%', no = parseMemberNo(q)
  return or(ilike(users.email, like), ilike(users.username, like), no ? eq(users.memberNo, no) : undefined)
}

/** 待处理的件数，五个标签页都显示。 */
export async function todoCount() {
  const [[a], [w], [f]] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(tierApplications).where(eq(tierApplications.status, 'pending')),
    db.select({ n: sql<number>`count(*)::int` }).from(withdrawals).where(eq(withdrawals.status, 'pending')),
    db.select({ n: sql<number>`count(*)::int` }).from(users).where(eq(users.referralStatus, 'flagged')),
  ])
  return a.n + w.n + f.n
}
export async function todoBoard() {
  const [applications, payouts, flagged, decided] = await Promise.all([
    db.select({ a: tierApplications, u: who, spent: spentSql }).from(tierApplications).innerJoin(users, eq(users.id, tierApplications.userId)).where(eq(tierApplications.status, 'pending')).orderBy(tierApplications.createdAt),
    db.select({ w: withdrawals, u: who }).from(withdrawals).innerJoin(users, eq(users.id, withdrawals.userId)).where(eq(withdrawals.status, 'pending')).orderBy(withdrawals.createdAt),
    db.select({ u: who, createdAt: users.createdAt, inviter: { id: inviter.id, email: inviter.email, username: inviter.username, memberNo: inviter.memberNo }, pending: sql<string>`coalesce((select sum(c.amount_micro_cny - c.reversed_micro_cny) from commissions c where c.invitee_id = users.id and c.status = 'pending'),0)` }).from(users).innerJoin(inviter, eq(inviter.id, users.invitedBy)).where(eq(users.referralStatus, 'flagged')).orderBy(users.createdAt),
    db.select({ w: withdrawals, u: who }).from(withdrawals).innerJoin(users, eq(users.id, withdrawals.userId)).where(inArray(withdrawals.status, ['paid', 'rejected'])).orderBy(desc(withdrawals.decidedAt)).limit(20),
  ])
  return { applications, payouts, flagged, decided }
}

export const PAGE = 50
export async function memberBoard(q: string, tier: Tier | null, page: number) {
  const since = new Date(Date.parse(monthOf(new Date()) + '-01T00:00:00Z') - 8 * 3600_000)
  const where = and(matchUser(q), tier ? eq(users.priceTier, tier) : undefined)
  const [counts, rows] = await Promise.all([
    db.select({ tier: users.priceTier, n: sql<number>`count(*)::int` }).from(users).where(matchUser(q)).groupBy(users.priceTier),
    db.select({
      u: who, tier: users.priceTier, since: users.tierSince, invitedBy: users.invitedBy, inviter: { id: inviter.id, email: inviter.email, username: inviter.username, memberNo: inviter.memberNo },
      invited: sql<number>`(select count(*)::int from users f where f.invited_by = users.id)`,
      spent: sql<string>`coalesce((select -sum(l.delta_micro_cny) from credit_ledger l where l.user_id = users.id and l.type in ('usage','refund') and l.created_at >= ${since.toISOString()}::timestamptz),0)`,
      applying: sql<string | null>`(select a.tier from tier_applications a where a.user_id = users.id and a.status = 'pending')`,
    }).from(users).leftJoin(inviter, eq(inviter.id, users.invitedBy)).where(where).orderBy(sql`${users.priceTier} = 'standard'`, desc(users.createdAt), users.id).limit(PAGE).offset((page - 1) * PAGE),
  ])
  return { counts: Object.fromEntries(counts.map(c => [c.tier, c.n])) as Record<string, number>, rows }
}

/** 每笔佣金用了什么：Token 看各类用量，按次的看规格和数量。 */
async function chargeDetails(ids: string[]) {
  if (!ids.length) return new Map<string, string>()
  const [t, u] = await Promise.all([
    db.select({ id: usageCharges.requestId, tokens: usageCharges.tokens }).from(usageCharges).where(inArray(usageCharges.requestId, ids)),
    db.select({ id: unitCharges.requestId, variant: unitCharges.variant, units: unitCharges.units, unit: unitModels.unit }).from(unitCharges).leftJoin(unitModels, eq(unitModels.modelId, unitCharges.modelId)).where(inArray(unitCharges.requestId, ids)),
  ])
  return new Map([...t.map(x => [x.id, tokenDetail(x.tokens)] as const), ...u.map(x => [x.id, unitDetail(x.variant, x.units, x.unit)] as const)])
}
export async function commissionBoard(filter: { inviterId?: string; q: string; period?: string }, page: number) {
  const where = and(filter.inviterId ? eq(commissions.inviterId, filter.inviterId) : undefined, filter.period ? eq(commissions.period, filter.period) : undefined, matchUser(filter.q))
  // users 是好友（被邀请人）
  const rows = await db.select({ c: commissions, invitee: { ...who, referralStatus: users.referralStatus }, inviter: { id: inviter.id, email: inviter.email, username: inviter.username, memberNo: inviter.memberNo, status: inviter.status, priceTier: inviter.priceTier, commissionPausedAt: inviter.commissionPausedAt }, settledAt: commissionSettlements.settledAt })
    .from(commissions).innerJoin(users, eq(users.id, commissions.inviteeId)).innerJoin(inviter, eq(inviter.id, commissions.inviterId)).leftJoin(commissionSettlements, eq(commissionSettlements.id, commissions.releaseId))
    .where(where).orderBy(desc(commissions.createdAt), commissions.requestId).limit(PAGE + 1).offset((page - 1) * PAGE)
  const list = rows.slice(0, PAGE), ids = list.map(r => r.c.requestId)
  const refunds = ids.length ? await db.select().from(chargeRefunds).where(inArray(chargeRefunds.requestId, ids)).orderBy(chargeRefunds.createdAt) : []
  const holds = new Map<string, string | null>()
  for (const r of list) if (r.c.status === 'pending' && !holds.has(r.inviter.id)) holds.set(r.inviter.id, await holdReason(r.inviter))
  const details = await chargeDetails(ids)
  return { more: rows.length > PAGE, rows: list.map(r => ({ ...r, detail: details.get(r.c.requestId) ?? '', hold: r.c.status !== 'pending' ? null : holds.get(r.inviter.id) ?? (r.invitee.referralStatus === 'flagged' ? 'flagged' : null), refund: refunds.filter(x => x.requestId === r.c.requestId).at(-1) ?? null })) }
}
export const itemLabel = (item: string) => TOKEN_LABEL[item] ?? item

/** 正在累计（或核对中）的月份，以及每个人预计发多少。算法和 settle.ts 一致。 */
export async function settlementBoard(now = new Date()) {
  const due = duePeriod(now)
  const [[ran], [left]] = await Promise.all([
    db.select().from(settlementRuns).where(eq(settlementRuns.period, due)),
    db.select({ n: sql<number>`count(*)::int` }).from(commissions).where(and(eq(commissions.status, 'pending'), sql`${commissions.period} <= ${due}`)),
  ])
  const period = ran || !left.n ? shiftMonth(due, 1) : due
  const sums = await db.select({ inviterId: commissions.inviterId, status: users.referralStatus, current: sql<boolean>`${commissions.period} = ${period}`, total: netAmount }).from(commissions).innerJoin(users, eq(users.id, commissions.inviteeId))
    .where(and(eq(commissions.status, 'pending'), sql`${commissions.period} <= ${period}`)).groupBy(commissions.inviterId, users.referralStatus, sql`3`)
  const debts = await db.selectDistinct({ id: chargeRefunds.inviterId }).from(chargeRefunds).where(sql`${chargeRefunds.clawbackLeftMicroCny} > 0`)
  const ids = [...new Set([...sums.map(s => s.inviterId), ...debts.map(d => d.id!)])]
  const people = ids.length ? await db.select({ ...who, status: users.status, priceTier: users.priceTier, commissionPausedAt: users.commissionPausedAt, invited: sql<number>`(select count(*)::int from users f where f.invited_by = users.id)` }).from(users).where(inArray(users.id, ids)) : []
  const rows = []
  for (const p of people) {
    const mine = sums.filter(s => s.inviterId === p.id), add = (f: (s: (typeof mine)[number]) => boolean) => mine.filter(f).reduce((t, s) => t + Number(s.total), 0)
    const fresh = add(s => s.current), carried = add(s => !s.current), flagged = add(s => s.status !== 'ok'), ok = fresh + carried - flagged
    const reason = await holdReason(p), debt = await debtOf(p.id), sendable = reason ? 0 : ok, clawback = Math.min(sendable, debt)
    rows.push({ p, fresh, carried, debt, clawback, held: fresh + carried - sendable, pay: sendable - clawback, reason: reason ?? (flagged > 0 ? 'flagged' : null) })
  }
  rows.sort((a, b) => b.pay - a.pay || b.fresh - a.fresh)
  const history = await db.select({ period: commissionSettlements.period, people: sql<number>`count(*) filter (where ${commissionSettlements.paidMicroCny} > 0)::int`, at: sql<string>`max(${commissionSettlements.settledAt})`, gross: sql<string>`sum(${commissionSettlements.grossMicroCny})`, clawback: sql<string>`sum(${commissionSettlements.clawbackMicroCny})`, held: sql<string>`sum(${commissionSettlements.heldMicroCny})`, paid: sql<string>`sum(${commissionSettlements.paidMicroCny})` })
    .from(commissionSettlements).groupBy(commissionSettlements.period).orderBy(desc(commissionSettlements.period)).limit(24)
  return { period, payAt: payDate(period), checking: monthOf(now) !== period, rows, history }
}

/** 补退页：按请求 ID、会员编号、邮箱或用户名找消费。 */
export async function findCharges(q: string): Promise<{ charges: (Charge & { who: string })[]; note: string | null }> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q)
  if (uuid) {
    const list = await listCharges({ requestId: q.toLowerCase() })
    const [u] = list[0] ? await db.select().from(users).where(eq(users.id, list[0].userId)) : []
    return { charges: list.map(c => ({ ...c, who: displayName(u) })), note: list.length ? null : '找不到这笔消费，或它没有扣过钱。' }
  }
  const found = await db.select(who).from(users).where(matchUser(q)).limit(6)
  if (found.length !== 1) return { charges: [], note: found.length ? '找到 ' + (found.length > 5 ? '5 个以上' : found.length + ' 个') + '账号，请填完整的编号或邮箱：' + found.slice(0, 5).map(displayName).join('、') : '没有找到这个账号。' }
  const charges = await listCharges({ userId: found[0].id })
  return { charges: charges.map(c => ({ ...c, who: displayName(found[0]) })), note: charges.length ? null : displayName(found[0]) + ' 还没有扣过钱的消费。' }
}
export async function refundHistory(limit = 100) {
  const rows = await db.select({ r: chargeRefunds, u: who, inviter: { email: inviter.email, username: inviter.username }, actor: { email: actor.email, username: actor.username } }).from(chargeRefunds)
    .innerJoin(users, eq(users.id, chargeRefunds.userId)).leftJoin(inviter, eq(inviter.id, chargeRefunds.inviterId)).leftJoin(actor, eq(actor.id, chargeRefunds.actorId)).orderBy(desc(chargeRefunds.createdAt)).limit(limit)
  const ids = [...new Set(rows.map(r => r.r.requestId))]
  if (!ids.length) return []
  const [t, u] = await Promise.all([
    db.select({ id: usageCharges.requestId, model: usageCharges.modelId, at: usageCharges.createdAt }).from(usageCharges).where(inArray(usageCharges.requestId, ids)),
    db.select({ id: unitCharges.requestId, model: unitCharges.modelId, at: unitCharges.createdAt }).from(unitCharges).where(inArray(unitCharges.requestId, ids)),
  ])
  const charges = new Map([...t, ...u].map(c => [c.id, c]))
  return rows.map(r => ({ ...r, charge: charges.get(r.r.requestId) ?? null }))
}
/** 用户自己的佣金进出：累计已进余额、累计已提现。 */
export async function commissionFlow(userId: string) {
  const [r] = await db.select({ earned: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}) filter (where ${creditLedger.type}='commission'),0)`, out: sql<string>`coalesce(-sum(${creditLedger.deltaMicroCny}) filter (where ${creditLedger.type}='withdraw'),0)` }).from(creditLedger).where(eq(creditLedger.userId, userId))
  return { earned: Number(r.earned), out: Number(r.out) }
}
