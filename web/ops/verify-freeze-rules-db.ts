/** 冻结规则：每日封顶（账号、全站、北京时间换日）、并发只退一次、服务重启留下的在途请求、连续失败暂停。运行：tsx --conditions=react-server ops/verify-freeze-rules-db.ts */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

async function main() {
  const { db } = await import('../lib/db')
  const { eq, inArray } = await import('drizzle-orm')
  const S = await import('../lib/db/schema')
  const { settleFailure, releaseStalePending, autoReleaseSummary } = await import('../lib/gateway/auto-release')
  const B = await import('../lib/gateway/breaker')
  const users = await db.insert(S.users).values([1, 2].map(n => ({ email: 'fr' + n + '-' + randomUUID().slice(0, 8) + '@test.local' }))).returning()
  const [a, c] = users.map(u => u.id)
  // 进价 1 元/百万：100 万输入 = ¥1（不含长档翻倍）
  const snapshot = { modelId: 'gpt-x', version: 1, prices: { input: '4', output: '16', cacheRead: null, cacheWrite: null }, cost: { input: '1', output: '4', cacheRead: null, cacheWrite: null }, costGroup: 'g', maxPromptTokens: 400000 }
  const add = async (userId: string, over: Partial<typeof S.requestBudgets.$inferInsert> = {}) => {
    const requestId = randomUUID()
    await db.insert(S.requestBudgets).values({ requestId, userId, keyId: randomUUID(), checkId: randomUUID(), snapshot, route: { mode: 'real' } as never, maxInput: 400000, maxOutput: 32000, reservedMicroCny: 3_000_000, dispatchedAt: new Date(), ...over })
    return requestId
  }
  const row = async (id: string) => (await db.select().from(S.requestBudgets).where(eq(S.requestBudgets.requestId, id)))[0]
  const base = (await autoReleaseSummary()).siteToday
  try {
    process.env.YUNMENG_AUTO_RELEASE_USER_CNY = '1'; process.env.YUNMENG_AUTO_RELEASE_SITE_CNY = String(base / 1e6 + 1.5)
    // 每次 25 万输入 = ¥0.25：账号额度 ¥1 正好退 4 次，并发也不会多退
    const ids = await Promise.all(Array.from({ length: 6 }, () => add(a)))
    const results = await Promise.all(ids.map(id => settleFailure(a, id, '测试', { input: 250000, output: 0 })))
    assert.equal(results.filter(r => r.released).length, 4)
    const held = results.find(r => !r.released)!; assert.deepEqual(held, { released: false, heldMicroCny: 1_000_000 }) // 只冻结估算售价
    assert.equal((await row(ids[results.findIndex(r => r.released)])).reason, 'auto_released:250000: 测试')
    // 重复处理同一笔不会改变结果
    assert.deepEqual(await settleFailure(a, ids[0], '再来', { input: 1, output: 0 }), results[0])
    // 全站额度还剩 ¥0.5；超过 27.2 万按翻倍估算
    let id = await add(c); assert.equal((await settleFailure(c, id, 'x', { input: 300000, output: 0 })).released, false)
    id = await add(c); assert.equal((await settleFailure(c, id, 'x', { input: 200000, output: 50000 })).released, true) // 0.2 + 0.2
    id = await add(c); assert.equal((await settleFailure(c, id, 'x', { input: 200000, output: 0 })).released, false)
    const s = await autoReleaseSummary(); assert.equal(s.siteToday, base + 1_400_000); assert.ok(s.overQuota >= 4); assert.equal(s.rows[0].detail, 'x')
    // 昨天（北京时间）退回的不占今天的额度
    await db.update(S.requestBudgets).set({ updatedAt: new Date(Date.now() - 25 * 3600_000) }).where(inArray(S.requestBudgets.requestId, ids))
    id = await add(a); assert.equal((await settleFailure(a, id, 'x', { input: 200000, output: 0 })).released, true)
    // 关闭开关：一律转人工
    process.env.YUNMENG_AUTO_RELEASE = 'off'; id = await add(a); assert.equal((await settleFailure(a, id, 'x', { input: 1, output: 0 })).released, false); delete process.env.YUNMENG_AUTO_RELEASE
    // 没派发的直接释放；服务重启留下的在途请求 35 分钟后退回，之前不动
    const ago = (m: number) => new Date(Date.now() - m * 60000)
    const young = await add(c, { updatedAt: ago(30) }), stale = await add(c, { updatedAt: ago(36), maxInput: 1000 }), idle = await add(c, { updatedAt: ago(36), dispatchedAt: null })
    await releaseStalePending(c)
    assert.equal((await row(young)).status, 'pending'); assert.match((await row(stale)).reason ?? '', /^auto_released:\d+: 请求中断/); assert.equal((await row(idle)).reason, 'not_dispatched')
    // 连续失败暂停：成功清零；5 次后暂停 60 秒，到点放行并重新计数；不同模型互不影响
    const t = Date.now()
    for (let i = 0; i < 4; i++) B.noteFailure('k', 'm', t)
    B.noteSuccess('k', 'm'); for (let i = 0; i < 4; i++) B.noteFailure('k', 'm', t); assert.equal(B.pausedSeconds('k', 'm', t), 0)
    B.noteFailure('k', 'm', t); assert.equal(B.pausedSeconds('k', 'm', t), 60); assert.equal(B.pausedSeconds('k', 'm2', t), 0)
    B.noteFailure('k', 'm', t + 30_000); assert.equal(B.pausedSeconds('k', 'm', t + 30_000), 30); assert.equal(B.pausedSeconds('k', 'm', t + 60_000), 0)
    console.log('冻结规则：每日封顶、并发、换日、重启中断、连续失败暂停 通过')
  } finally {
    await db.delete(S.requestBudgets).where(inArray(S.requestBudgets.userId, [a, c])); await db.delete(S.users).where(inArray(S.users.id, [a, c]))
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
