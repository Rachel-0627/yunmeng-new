/** 失败请求提醒：后台横幅（给管理员）与控制台提示（给用户）。只读查询，不改任何数据。 */
import { and, count, eq, gte, inArray, sql } from 'drizzle-orm'
import { db } from '../db'
import { requestBudgets } from '../db/schema'
import { unitCharges } from '../db/schema-unit'
import { AUTO_RELEASED_PREFIX, autoReleaseDailyLimit, autoReleaseEnabled } from './auto-release'

const DAY_MS = 24 * 60 * 60 * 1000
/** 某模型 24 小时内至少失败这么多次、且失败占比达到这个比例才提醒，避免偶发失败刷屏。 */
const MIN_FAILURES = 3, MIN_RATE = 0.3
const real = sql`${requestBudgets.route}->>'mode' = 'real'`
const autoReleased = sql`${requestBudgets.status} = 'released' and ${requestBudgets.reason} like ${AUTO_RELEASED_PREFIX + '%'}`
/** 平台侧失败：不含 400/404/413/415/422 这类请求本身有问题的拒绝，也不含未发出就取消的。 */
const failed = sql`(${requestBudgets.status} = 'review' or (${requestBudgets.status} = 'released' and (${requestBudgets.reason} like ${AUTO_RELEASED_PREFIX + '%'} or ${requestBudgets.reason} like 'not_sent: %' or ${requestBudgets.reason} like 'manual_%' or ${requestBudgets.reason} in ('upstream_http_401','upstream_http_403','upstream_http_429','upstream_http_503','upstream_http_529'))))`

export type OpsAlerts = {
  /** 不会自动退回、要管理员处理的条数（含按张/按秒的待核对） */
  manual: number
  autoReleased24h: number
  failing: { model: string; failed: number; total: number }[]
}
export async function opsAlerts(): Promise<OpsAlerts> {
  const since = new Date(Date.now() - DAY_MS)
  const releasedByUser = sql`(select count(*) from request_budgets r where r.user_id = ${requestBudgets.userId} and r.status = 'released' and r.reason like ${AUTO_RELEASED_PREFIX + '%'} and r.updated_at >= ${since.toISOString()}::timestamptz)`
  const waitsForAuto = autoReleaseEnabled() ? sql`(coalesce(${requestBudgets.reason}, '') like 'unknown: %' and ${releasedByUser} < ${autoReleaseDailyLimit()})` : sql`false`
  const [[manual], [unit], [auto], models] = await Promise.all([
    db.select({ n: count() }).from(requestBudgets).where(and(eq(requestBudgets.status, 'review'), real, sql`not ${waitsForAuto}`)),
    db.select({ n: count() }).from(unitCharges).where(eq(unitCharges.status, 'review')),
    db.select({ n: count() }).from(requestBudgets).where(and(autoReleased, gte(requestBudgets.updatedAt, since))),
    db.select({ model: sql<string>`${requestBudgets.snapshot}->>'modelId'`, failed: sql<number>`(count(*) filter (where ${failed}))::int`, total: sql<number>`count(*)::int` })
      .from(requestBudgets).where(and(real, gte(requestBudgets.createdAt, since), inArray(requestBudgets.status, ['review', 'released', 'settled']))).groupBy(sql`1`),
  ])
  return {
    manual: manual.n + unit.n, autoReleased24h: auto.n,
    failing: models.filter(m => m.failed >= MIN_FAILURES && m.failed / m.total >= MIN_RATE).sort((a, b) => b.failed - a.failed),
  }
}

export type UserNotice = { reviewCount: number; reviewMicroCny: number; releasedCount: number; releasedMicroCny: number }
/** 用户自己的：正在待核对的冻结，以及 24 小时内已自动退回的。 */
export async function userRequestNotice(userId: string): Promise<UserNotice> {
  const recent = sql`${autoReleased} and ${requestBudgets.updatedAt} >= ${new Date(Date.now() - DAY_MS).toISOString()}::timestamptz`
  const review = sql`${requestBudgets.status} = 'review'`
  const [r] = await db.select({
    reviewCount: sql<number>`(count(*) filter (where ${review}))::int`, reviewMicroCny: sql<string>`coalesce(sum(${requestBudgets.reservedMicroCny}) filter (where ${review}), 0)`,
    releasedCount: sql<number>`(count(*) filter (where ${recent}))::int`, releasedMicroCny: sql<string>`coalesce(sum(${requestBudgets.reservedMicroCny}) filter (where ${recent}), 0)`,
  }).from(requestBudgets).where(and(eq(requestBudgets.userId, userId), inArray(requestBudgets.status, ['review', 'released'])))
  return { reviewCount: r.reviewCount, reviewMicroCny: Number(r.reviewMicroCny), releasedCount: r.releasedCount, releasedMicroCny: Number(r.releasedMicroCny) }
}
