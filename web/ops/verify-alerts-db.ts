/** 失败请求提醒：人工处理数、自动退回数、失败偏多的模型、用户自己的提示。运行：tsx ops/verify-alerts-db.ts */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import { requestBudgets } from '../lib/db/schema'
import { opsAlerts, userRequestNotice } from '../lib/gateway/alerts'

async function main() {
  const s = randomUUID().slice(0, 8), a = randomUUID(), b = randomUUID()
  const bad = 'bad-' + s, fine = 'fine-' + s, client = 'client-' + s
  const row = (userId: string, modelId: string, status: string, reason: string | null, ageMs = 0) => ({ requestId: randomUUID(), userId, keyId: randomUUID(), checkId: randomUUID(), snapshot: { modelId } as never, route: { mode: 'real' } as never, maxInput: 1, maxOutput: 1, reservedMicroCny: 1_000_000, status, reason, createdAt: new Date(Date.now() - ageMs), updatedAt: new Date(Date.now() - ageMs) })
  const before = await opsAlerts()
  try {
    await db.insert(requestBudgets).values([
      row(a, bad, 'review', 'unknown: 上游返回 HTTP 500'), // 会自动退回，不算人工
      row(a, bad, 'review', 'metered: 实际用量超过预占'), row(a, bad, 'review', 'unknown'), // 两条都要人工
      row(a, bad, 'released', 'auto_released: 上游返回 HTTP 500'), row(a, bad, 'settled', null),
      row(a, bad, 'released', 'auto_released: 旧的', 25 * 3600_000), // 超过 24 小时
      ...Array.from({ length: 20 }, () => row(b, fine, 'settled', null)), ...Array.from({ length: 3 }, () => row(b, fine, 'released', 'not_sent: x')), // 3/23，低于 30%
      ...Array.from({ length: 5 }, () => row(b, client, 'released', 'upstream_http_400')), // 请求本身的问题，不算失败
    ])
    let now = await opsAlerts()
    assert.equal(now.manual - before.manual, 2); assert.equal(now.autoReleased24h - before.autoReleased24h, 1)
    assert.deepEqual(now.failing.find(f => f.model === bad), { model: bad, failed: 4, total: 5 })
    assert.ok(!now.failing.some(f => f.model === fine || f.model === client))
    // 达到每日上限或关闭自动退回后，等待自动退回的那条也算人工
    process.env.YUNMENG_AUTO_RELEASE_DAILY = '1'; now = await opsAlerts(); assert.ok(now.manual - before.manual >= 3); delete process.env.YUNMENG_AUTO_RELEASE_DAILY
    process.env.YUNMENG_AUTO_RELEASE = 'off'; now = await opsAlerts(); assert.ok(now.manual - before.manual >= 3); delete process.env.YUNMENG_AUTO_RELEASE
    assert.deepEqual(await userRequestNotice(a), { reviewCount: 3, reviewMicroCny: 3_000_000, releasedCount: 1, releasedMicroCny: 1_000_000 })
    assert.deepEqual(await userRequestNotice(randomUUID()), { reviewCount: 0, reviewMicroCny: 0, releasedCount: 0, releasedMicroCny: 0 })
    console.log('失败请求提醒通过')
  } finally { await db.delete(requestBudgets).where(inArray(requestBudgets.userId, [a, b])) }
}
main().then(() => process.exit(0), e => { console.error(e); process.exit(1) })
