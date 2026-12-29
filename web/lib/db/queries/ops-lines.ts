/** 后台「线路」三页的汇总：哪些模型没绑路由、每个分组有多少能用的模型、上游的成功率和用时。只读。 */
import { and, countDistinct, eq, ne, sql } from 'drizzle-orm'
import { db } from '../index'
import { apiKeys, modelRoutes, models, productGroupSettings, requestBudgets } from '../schema'
import { unitCharges, unitModels } from '../schema-unit'

export type LineState = 'live' | 'broken' | 'suspended' | 'draft' | 'mock'
export type Line = { modelRowId: string; model: string; group: string; origin: string; state: LineState }

/** 真正能接客户请求的只有 live：路由在线，而且模型在售、分组在售、价格版本一致（和网关的检查相同）。 */
export async function listLines(): Promise<Line[]> {
  const rows = await db.select({ modelRowId: models.id, model: models.modelId, modelStatus: models.status, version: models.priceVersion, group: modelRoutes.productGroup, groupStatus: productGroupSettings.status, routeVersion: modelRoutes.priceVersion, status: modelRoutes.status, config: modelRoutes.config })
    .from(modelRoutes).innerJoin(models, eq(models.id, modelRoutes.modelRowId)).leftJoin(productGroupSettings, eq(productGroupSettings.groupId, modelRoutes.productGroup)).orderBy(models.modelId, modelRoutes.productGroup)
  return rows.map(r => ({
    modelRowId: r.modelRowId, model: r.model, group: r.group, origin: r.config.origin,
    state: r.config.mode !== 'real' ? 'mock'
      : r.status === 'live' ? (r.modelStatus === 'active' && r.groupStatus === 'live' && r.version === r.routeVersion ? 'live' : 'broken')
      : r.status === 'suspended' ? 'suspended' : 'draft',
  }))
}

/** 每个分组：能用的模型数、停用或草稿的路由数、有效的客户密钥数和用这个分组的客户数。 */
export async function groupStats() {
  const [lines, keys] = await Promise.all([
    listLines(),
    db.select({ group: apiKeys.productGroup, keys: sql<number>`count(*)::int`, users: countDistinct(apiKeys.userId) }).from(apiKeys).where(eq(apiKeys.status, 'active')).groupBy(apiKeys.productGroup),
  ])
  const byKey = new Map(keys.map(k => [k.group, k]))
  return (group: string) => {
    const own = lines.filter(l => l.group === group), live = own.filter(l => l.state === 'live').length
    return { live, off: own.length - live, keys: byKey.get(group)?.keys ?? 0, users: byKey.get(group)?.users ?? 0 }
  }
}

/**
 * 每笔请求对上游来说算成功还是失败：
 *   ok    上游完整返回并给了用量
 *   fail  连不上、超时、断流、报错、限流、密钥被拒、没给用量
 *   null  不算：还在进行中；客户请求本身有问题（400、413、415、422）；本站重启打断的
 */
const tokenResult = sql`case
  when ${requestBudgets.status} = 'pending' or ${requestBudgets.reason} = 'manual_stale_review' or ${requestBudgets.reason} like '%服务重启%' or ${requestBudgets.reason} in ('upstream_http_400','upstream_http_413','upstream_http_415','upstream_http_422') then null
  when (${requestBudgets.status} = 'settled' and ${requestBudgets.reason} is null) or ${requestBudgets.reason} like 'metered: %' then 'ok'
  else 'fail' end`
const unitResult = sql`case
  when ${unitCharges.status} = 'pending' or ${unitCharges.reason} in ('上游拒绝 400','上游拒绝 413','上游拒绝 415','上游拒绝 422') then null
  when ${unitCharges.status} = 'settled' then 'ok'
  else 'fail' end`

export type Health = { requests: number; ok: number; day: { requests: number; ok: number }; /** 秒，只有同步返回的请求才有 */ p50: number | null; p95: number | null; failedAt: Date | null; failReason: string | null }
export type ModelHealth = Health & { model: string }
export type UpstreamHealth = Health & { origin: string; lines: number; models: ModelHealth[] }

/** 失败原因写成能看懂的话；去掉内部前缀。 */
export function failText(reason: string | null) {
  if (!reason) return '没有记录原因'
  const http = /^upstream_http_(\d+)(?:: ([\s\S]*))?$/.exec(reason)
  if (http) return '上游返回 HTTP ' + http[1] + ({ 401: '（密钥被拒）', 403: '（密钥被拒）', 429: '（限流）', 503: '（繁忙）', 529: '（繁忙）' }[http[1]] ?? '') + (http[2] ? '：' + http[2] : '')
  if (reason === 'manual_verified_no_usage') return '人工核对：没有用量'
  if (reason === 'unknown') return '结果未知'
  return reason.replace(/^auto_released:\d+: /, '').replace(/^unknown: /, '').replace(/^not_sent: /, '没连上上游：')
}

/** 最近 7 天各上游的情况，按实际发给它的客户请求统计。正在用但没有请求的上游也列出来。 */
export async function upstreamHealth(now = Date.now()): Promise<UpstreamHealth[]> {
  const week = new Date(now - 7 * 86_400_000).toISOString(), day = new Date(now - 86_400_000).toISOString()
  // 完成用时 = 从发给上游到收完整个回答。视频、音频是排队任务，定时去查结果，用时不准，不算。
  const all = sql`
    select ${requestBudgets.route}->>'origin' as origin, ${requestBudgets.snapshot}->>'modelId' as model, ${requestBudgets.createdAt} as at, ${requestBudgets.reason} as reason, ${tokenResult} as result,
      case when ${requestBudgets.status} = 'settled' and ${requestBudgets.reason} is null then extract(epoch from ${requestBudgets.updatedAt} - ${requestBudgets.dispatchedAt}) end as seconds
    from ${requestBudgets} where ${requestBudgets.dispatchedAt} is not null and ${requestBudgets.route}->>'mode' = 'real' and ${requestBudgets.createdAt} >= ${week}::timestamptz
    union all
    select ${unitCharges.upstreamRoute}->>'origin', ${unitCharges.modelId}, ${unitCharges.createdAt}, ${unitCharges.reason}, ${unitResult},
      case when ${unitCharges.status} = 'settled' and ${unitModels.kind} = 'image' then extract(epoch from ${unitCharges.updatedAt} - ${unitCharges.createdAt}) end
    from ${unitCharges} left join ${unitModels} on ${unitModels.modelId} = ${unitCharges.modelId} where ${unitCharges.upstreamRoute} is not null and ${unitCharges.createdAt} >= ${week}::timestamptz`
  const [stats, lines, units] = await Promise.all([
    db.execute(sql`select origin, model, count(*)::int as requests, count(*) filter (where result = 'ok')::int as ok,
        count(*) filter (where at >= ${day}::timestamptz)::int as day_requests, count(*) filter (where result = 'ok' and at >= ${day}::timestamptz)::int as day_ok,
        percentile_cont(0.5) within group (order by seconds) as p50, percentile_cont(0.95) within group (order by seconds) as p95,
        extract(epoch from max(at) filter (where result = 'fail')) as failed_at, (array_agg(reason order by at desc) filter (where result = 'fail'))[1] as fail_reason
      from (${all}) t where result is not null group by grouping sets ((origin), (origin, model)) order by requests desc`),
    listLines(),
    db.select({ upstream: unitModels.upstream }).from(unitModels).where(and(eq(unitModels.status, 'live'), ne(sql`coalesce(${unitModels.upstream}->>'origin', '')`, ''))),
  ])
  const num = (v: unknown) => v === null ? null : Number(v)
  const read = (r: Record<string, unknown>): Health => ({ requests: Number(r.requests), ok: Number(r.ok), day: { requests: Number(r.day_requests), ok: Number(r.day_ok) }, p50: num(r.p50), p95: num(r.p95), failedAt: r.failed_at === null ? null : new Date(Number(r.failed_at) * 1000), failReason: r.failed_at === null ? null : failText(r.fail_reason as string | null) })
  const out = new Map<string, UpstreamHealth>()
  const at = (origin: string) => { let u = out.get(origin); if (!u) out.set(origin, u = { origin, lines: 0, models: [], requests: 0, ok: 0, day: { requests: 0, ok: 0 }, p50: null, p95: null, failedAt: null, failReason: null }); return u }
  for (const r of stats as unknown as Record<string, unknown>[]) {
    const u = at(String(r.origin))
    if (r.model === null) Object.assign(u, read(r)); else u.models.push({ model: String(r.model), ...read(r) })
  }
  for (const l of lines) if (l.state === 'live') at(l.origin).lines++
  for (const m of units) at(m.upstream!.origin).lines++
  return [...out.values()].sort((a, b) => b.requests - a.requests || b.lines - a.lines)
}
