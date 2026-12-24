/**
 * 待核对请求的自动退回。
 *
 * 上游超时、断流、报 500 或没返回用量时，分不清上游是否收费，请求先转「待核对」并冻结预占。
 * 等待期过后自动解冻给用户，不扣费；上游万一收了费由平台承担，后台「异常对账」保留记录供核对。
 *
 * 不自动退回的情况（仍由管理员处理）：
 *   - 已拿到可信用量但结算失败（reason 以 metered: 开头）：知道用了多少，应按实际用量结算；
 *   - 用户 24 小时内自动退回次数已达上限：防止有人反复制造失败来白用；
 *   - 本功能上线前转入的旧记录（reason 只有 unknown、没有具体原因）。
 * 客户端主动断开不会走到这里：网关会继续读完上游并正常结算。
 *
 * 没有后台定时任务：在查余额和发起调用前按用户检查，用户看到余额时就已经是解冻后的数字。
 *
 * 环境变量：YUNMENG_AUTO_RELEASE=off 关闭；YUNMENG_AUTO_RELEASE_MINUTES 等待分钟数（默认 2）；
 *           YUNMENG_AUTO_RELEASE_DAILY 每用户 24 小时次数上限（默认 20）。
 */
import { and, asc, count, desc, eq, gte, inArray, like, lt, or, sql } from 'drizzle-orm'
import { db } from '../db'
import { requestBudgets, users } from '../db/schema'
import { logger } from '../logger'

export const AUTO_RELEASED_PREFIX = 'auto_released: '
/** 流式请求最长 30 分钟；超过 35 分钟仍在途的，只可能是服务重启时中断的。 */
const STALE_PENDING_MS = 35 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const positive = (name: string, fallback: number) => { const v = Number(process.env[name]); return Number.isSafeInteger(v) && v > 0 ? v : fallback }

export function autoReleaseEnabled() { return process.env.YUNMENG_AUTO_RELEASE !== 'off' }
export const autoReleaseDailyLimit = () => positive('YUNMENG_AUTO_RELEASE_DAILY', 20)

/** 解冻该用户已过等待期的待核对请求，返回解冻条数。 */
export async function releaseExpiredHolds(userId: string): Promise<number> {
  if (!autoReleaseEnabled()) return 0
  const waitMs = positive('YUNMENG_AUTO_RELEASE_MINUTES', 2) * 60 * 1000, daily = autoReleaseDailyLimit()
  const eligible = () => and(eq(requestBudgets.userId, userId), sql`${requestBudgets.route}->>'mode' = 'real'`, or(
    and(eq(requestBudgets.status, 'review'), like(requestBudgets.reason, 'unknown: %'), lt(requestBudgets.updatedAt, new Date(Date.now() - waitMs))),
    and(eq(requestBudgets.status, 'pending'), lt(requestBudgets.updatedAt, new Date(Date.now() - STALE_PENDING_MS)))))
  // 绝大多数时候没有待退回的记录，先不加锁查一次。
  if (!(await db.select({ id: requestBudgets.requestId }).from(requestBudgets).where(eligible()).limit(1)).length) return 0
  const released = await db.transaction(async tx => {
    // 与预占、结算、人工裁决共用用户锁，锁内重新筛选，避免重复处理。
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update')
    if (!user) return []
    const [used] = await tx.select({ n: count() }).from(requestBudgets).where(and(eq(requestBudgets.userId, userId), eq(requestBudgets.status, 'released'), like(requestBudgets.reason, AUTO_RELEASED_PREFIX + '%'), gte(requestBudgets.updatedAt, new Date(Date.now() - DAY_MS))))
    const quota = daily - used.n
    if (quota <= 0) return []
    const rows = await tx.select({ id: requestBudgets.requestId }).from(requestBudgets).where(eligible()).orderBy(asc(requestBudgets.createdAt)).limit(quota)
    if (!rows.length) return []
    return tx.update(requestBudgets).set({ status: 'released', actualMicroCny: 0, updatedAt: new Date(), reason: sql`${AUTO_RELEASED_PREFIX} || coalesce(regexp_replace(${requestBudgets.reason}, '^unknown: ', ''), '请求中断，未结束')` })
      .where(inArray(requestBudgets.requestId, rows.map(r => r.id))).returning({ id: requestBudgets.requestId, reserved: requestBudgets.reservedMicroCny })
  })
  for (const r of released) logger.info('待核对请求自动退回', { requestId: r.id, userId, reservedMicroCny: r.reserved })
  return released.length
}

/** 供查余额和发起调用前使用：退回失败不影响主流程，冻结保持原样。 */
export async function tryReleaseExpiredHolds(userId: string): Promise<void> {
  try { await releaseExpiredHolds(userId) } catch (e) { logger.error('自动退回失败', { userId, detail: e instanceof Error ? e.message.slice(0, 160) : 'unknown' }) }
}

/** 后台核对用：最近自动退回的请求。 */
export async function listAutoReleased() {
  return db.select({ requestId: requestBudgets.requestId, userId: requestBudgets.userId, model: sql<string>`${requestBudgets.snapshot}->>'modelId'`, reserved: requestBudgets.reservedMicroCny, reason: requestBudgets.reason, dispatchedAt: requestBudgets.dispatchedAt, updatedAt: requestBudgets.updatedAt })
    .from(requestBudgets).where(and(eq(requestBudgets.status, 'released'), like(requestBudgets.reason, AUTO_RELEASED_PREFIX + '%'))).orderBy(desc(requestBudgets.updatedAt)).limit(100)
}
