/**
 * 失败请求的自动退回（Rachel 2026-12-24 同意的冻结规则）。
 *
 * 上游超时、断流、报 500 或没返回用量时，分不清上游是否收费：当场退回全部预占、不扣费，费用万一发生由平台承担。
 * 平台承担的钱按「估算进货成本」封顶：每账号每天、全站每天（北京时间自然日）。超出后改为冻结待人工核对，
 * 且只冻结估算金额，不按最高费用冻结。
 *
 * 不走这里的情况：
 *   - 请求没发到上游（not_sent）：不可能有费用，直接释放，不占额度；
 *   - 已拿到可信用量但结算失败（metered）：知道用了多少，留给管理员按实际用量结算。
 *
 * 退回金额记在 reason 里（auto_released:<估算微元>: 原因），不改表结构。
 * 环境变量：YUNMENG_AUTO_RELEASE=off 关闭（失败一律转人工）；
 *           YUNMENG_AUTO_RELEASE_USER_CNY（默认 5）、YUNMENG_AUTO_RELEASE_SITE_CNY（默认 50），单位元，0 表示不退。
 */
import { and, desc, eq, gte, isNull, like, lt, or, sql } from 'drizzle-orm'
import { db } from '../db'
import { requestBudgets, users } from '../db/schema'
import { logger } from '../logger'
import { chargeMicroCny, type PriceSnapshot } from '../pricing/cny'

const PREFIX = 'auto_released:'
/** 流式请求最长 30 分钟；超过 35 分钟仍在途的，只可能是服务重启时中断的。 */
const STALE_PENDING_MS = 35 * 60 * 1000
/** GPT 单次输入超过 27.2 万 token 时，上游输入单价约翻倍（估算成本用）。 */
const LONG_TIER = 272_000
const DAY_MS = 24 * 60 * 60 * 1000, BEIJING_MS = 8 * 60 * 60 * 1000

function limitMicro(name: string, fallback: number) {
  const raw = process.env[name], v = raw?.trim() ? Number(raw) : fallback
  return Number.isFinite(v) && v >= 0 && v <= 100_000 ? Math.round(v * 1_000_000) : fallback * 1_000_000
}
export const autoReleaseEnabled = () => process.env.YUNMENG_AUTO_RELEASE !== 'off'
export const autoReleaseLimits = () => ({ user: limitMicro('YUNMENG_AUTO_RELEASE_USER_CNY', 5), site: limitMicro('YUNMENG_AUTO_RELEASE_SITE_CNY', 50) })
/** 北京时间当天零点。 */
const dayStart = (now = Date.now()) => new Date(Math.floor((now + BEIJING_MS) / DAY_MS) * DAY_MS - BEIJING_MS)

export type Estimate = { input: number; output: number }
function estimated(snapshot: PriceSnapshot, e: Estimate) {
  const usage = { input: Math.max(0, Math.ceil(e.input)), output: Math.max(0, Math.ceil(e.output)), cacheRead: 0, cacheWrite: 0 }
  return {
    cost: chargeMicroCny(snapshot.cost, usage.input > LONG_TIER ? { ...usage, input: usage.input * 2 } : usage),
    price: chargeMicroCny(snapshot.prices, usage),
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
const sumToday = (tx: Tx | typeof db, userId?: string) => tx.select({ n: sql<string>`coalesce(sum(split_part(${requestBudgets.reason}, ':', 2)::bigint), 0)` }).from(requestBudgets)
  .where(and(eq(requestBudgets.status, 'released'), like(requestBudgets.reason, PREFIX + '%'), gte(requestBudgets.updatedAt, dayStart()), userId ? eq(requestBudgets.userId, userId) : undefined)).then(r => Number(r[0].n))

export type FailureResult = { released: true } | { released: false; heldMicroCny: number }
/** 已派发但没有可信用量的请求：额度内当场退回，超出则只冻结估算金额待核对。重复调用不会重复处理。 */
export async function settleFailure(userId: string, requestId: string, detail: string, estimate: Estimate): Promise<FailureResult> {
  const result = await db.transaction(async tx => {
    // 与预占、结算、人工裁决共用用户锁；全站额度再用一把事务锁串行化。
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update')
    if (!user) throw new Error('用户不存在')
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('yunmeng-auto-release'))`)
    const [b] = await tx.select().from(requestBudgets).where(and(eq(requestBudgets.requestId, requestId), eq(requestBudgets.userId, userId))).for('update')
    if (!b) throw new Error('预算不存在')
    if (b.status !== 'pending') return { released: b.status === 'released', heldMicroCny: b.status === 'review' ? b.reservedMicroCny : 0, cost: 0, fresh: false }
    const { cost, price } = estimated(b.snapshot, estimate), text = detail.slice(0, 200)
    let allowed = autoReleaseEnabled()
    if (allowed && b.dispatchedAt) {
      const limits = autoReleaseLimits()
      allowed = await sumToday(tx, userId) + cost <= limits.user && await sumToday(tx) + cost <= limits.site
    }
    if (allowed) {
      await tx.update(requestBudgets).set({ status: 'released', actualMicroCny: 0, reason: b.dispatchedAt ? PREFIX + cost + ': ' + text : 'not_dispatched', updatedAt: new Date() }).where(eq(requestBudgets.requestId, requestId))
      return { released: true, heldMicroCny: 0, cost, fresh: true }
    }
    const heldMicroCny = Math.min(b.reservedMicroCny, Math.max(1, price))
    await tx.update(requestBudgets).set({ status: 'review', reservedMicroCny: heldMicroCny, reason: 'unknown: ' + (autoReleaseEnabled() ? '今日自动退回额度已用完；' : '') + text, updatedAt: new Date() }).where(eq(requestBudgets.requestId, requestId))
    return { released: false, heldMicroCny, cost, fresh: true }
  })
  if (result.fresh) logger.info(result.released ? '失败请求自动退回' : '失败请求转人工核对', { requestId, userId, estimatedCostMicroCny: result.cost, heldMicroCny: result.heldMicroCny })
  return result.released ? { released: true } : { released: false, heldMicroCny: result.heldMicroCny }
}

/** 服务重启留下的在途请求：查余额和发起调用前按用户处理。失败不影响主流程。 */
export async function releaseStalePending(userId: string): Promise<void> {
  if (!autoReleaseEnabled()) return
  try {
    const rows = await db.select({ id: requestBudgets.requestId, maxInput: requestBudgets.maxInput }).from(requestBudgets).where(and(
      eq(requestBudgets.userId, userId), eq(requestBudgets.status, 'pending'), sql`${requestBudgets.route}->>'mode' = 'real'`, lt(requestBudgets.updatedAt, new Date(Date.now() - STALE_PENDING_MS)))).limit(16)
    for (const r of rows) await settleFailure(userId, r.id, '请求中断，未结束（服务重启）', { input: r.maxInput / 4, output: 0 })
  } catch (e) { logger.error('中断请求退回失败', { userId, detail: e instanceof Error ? e.message.slice(0, 160) : 'unknown' }) }
}

/** 后台用：今天已承担多少、最近退回了哪些。 */
export async function autoReleaseSummary() {
  const [siteToday, rows, [waiting]] = await Promise.all([
    sumToday(db),
    db.select({ requestId: requestBudgets.requestId, userId: requestBudgets.userId, user: { id: users.id, email: users.email, username: users.username, memberNo: users.memberNo }, model: sql<string>`${requestBudgets.snapshot}->>'modelId'`, reason: requestBudgets.reason, dispatchedAt: requestBudgets.dispatchedAt, updatedAt: requestBudgets.updatedAt })
      .from(requestBudgets).innerJoin(users, eq(users.id, requestBudgets.userId)).where(and(eq(requestBudgets.status, 'released'), like(requestBudgets.reason, PREFIX + '%'))).orderBy(desc(requestBudgets.updatedAt)).limit(100),
    db.select({ n: sql<number>`count(*)::int` }).from(requestBudgets).where(and(eq(requestBudgets.status, 'review'), or(isNull(requestBudgets.route), sql`${requestBudgets.route}->>'mode' = 'real'`), like(requestBudgets.reason, 'unknown: 今日自动退回额度已用完%'))),
  ])
  return {
    enabled: autoReleaseEnabled(), limits: autoReleaseLimits(), siteToday, overQuota: waiting.n,
    rows: rows.map(({ reason, ...r }) => { const m = /^auto_released:(\d+): ([\s\S]*)$/.exec(reason ?? ''); return { ...r, estimated: Number(m?.[1] ?? 0), detail: m?.[2] ?? '' } }),
  }
}
