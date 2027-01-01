/** 全站缓存命中率：只算近 30 天、所有用户合计、缓存写入算进分母、数据不足不显示。需要空的本机开发库。运行：tsx ops/verify-site-cache-hit.ts */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { inArray, sql } from 'drizzle-orm'
import { db } from '../lib/db'
import { users, usageDaily } from '../lib/db/schema'
import { hitPercent, siteCacheHit } from '../lib/db/queries/site-stats'

async function main() {
  assert.equal(hitPercent({ input: 0, cacheRead: 0, cacheWrite: 0 }), null)
  assert.equal(hitPercent({ input: 999_999, cacheRead: 0, cacheWrite: 0 }), null)
  assert.equal(hitPercent({ input: 500_000, cacheRead: 1_000_000, cacheWrite: 500_000 }), 50)
  const [{ n }] = await db.select({ n: sql<string>`count(*)` }).from(usageDaily)
  assert.equal(Number(n), 0, '开发库里已有用量，请用空库运行')
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10)
  const s = randomUUID().slice(0, 8)
  const [a, b] = await db.insert(users).values(['a', 'b'].map(x => ({ email: `site-hit-${x}-${s}@test.local` }))).returning()
  try {
    await db.insert(usageDaily).values([
      { userId: a.id, day: day(1), model: 'm', requests: 1, inputTokens: 100_000, cacheReadTokens: 900_000 },
      { userId: b.id, day: day(2), model: 'm', requests: 1, inputTokens: 600_000, cacheReadTokens: 300_000, cacheWriteTokens: 100_000 },
      { userId: b.id, day: day(40), model: 'm', requests: 1, inputTokens: 50_000_000 },
    ])
    const first = await siteCacheHit()
    assert.ok(first !== null && Math.abs(first - 60) < 1e-9)
    await db.delete(usageDaily).where(inArray(usageDaily.userId, [a.id]))
    assert.equal(await siteCacheHit(), first) // 10 分钟内用缓存
    console.log('全站缓存命中率：范围、合计、门槛、缓存 通过')
  } finally {
    await db.delete(usageDaily).where(inArray(usageDaily.userId, [a.id, b.id]))
    await db.delete(users).where(inArray(users.id, [a.id, b.id]))
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
