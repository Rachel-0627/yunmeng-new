/** 控制台概览给所有登录用户看的全站数据：只给出比例，不透露用量大小。没有对应的接口，只在登录后的页面里渲染。 */
import { gte, sql } from 'drizzle-orm'
import { db } from '../index'
import { usageDaily } from '../schema'
import { logger } from '../../logger'

/** 输入太少时比例没有代表性，不展示。 */
const MIN_INPUT = 1_000_000
const TTL_MS = 10 * 60_000, RETRY_MS = 60_000, WAIT_MS = 1_500

/** 命中率 = 缓存读取 /（未命中输入 + 缓存读取 + 缓存写入），与控制台、后台用户详情一致。 */
export function hitPercent(t: { input: number; cacheRead: number; cacheWrite: number }): number | null {
  const total = t.input + t.cacheRead + t.cacheWrite
  return total >= MIN_INPUT ? (t.cacheRead / total) * 100 : null
}

async function query() {
  // 和 usageTotals(userId, 30) 同一个范围，个人和全站才能对比
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)
  const [r] = await db.select({
    input: sql<string>`coalesce(sum(${usageDaily.inputTokens}),0)`,
    cacheRead: sql<string>`coalesce(sum(${usageDaily.cacheReadTokens}),0)`,
    cacheWrite: sql<string>`coalesce(sum(${usageDaily.cacheWriteTokens}),0)`,
  }).from(usageDaily).where(gte(usageDaily.day, since))
  return hitPercent({ input: Number(r?.input ?? 0), cacheRead: Number(r?.cacheRead ?? 0), cacheWrite: Number(r?.cacheWrite ?? 0) })
}

let value: number | null = null, until = 0, running: Promise<void> | null = null

/**
 * 全站近 30 天缓存命中率（百分比）；数据不足时为 null。
 * 每 10 分钟最多查一次库。查询慢或失败时用上次的值，不拖慢、不弄坏概览。
 */
export async function siteCacheHit(): Promise<number | null> {
  if (Date.now() < until) return value
  running ??= query()
    .then(v => { value = v; until = Date.now() + TTL_MS })
    .catch(e => { until = Date.now() + RETRY_MS; logger.warn('全站缓存命中率查询失败', { detail: e instanceof Error ? e.name : 'unknown' }) })
    .finally(() => { running = null })
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([running, new Promise<void>(r => { timer = setTimeout(r, WAIT_MS) })])
  clearTimeout(timer)
  return value
}
