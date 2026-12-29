/** 后台「线路」汇总：上游成功率和用时、哪些模型没绑、分组能用的模型数；卡密汇总。运行：tsx --conditions=react-server ops/verify-ops-lines-db.ts */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import * as S from '../lib/db/schema'
import { unitCharges, unitModels, type UnitUpstream } from '../lib/db/schema-unit'
import { redeemBatches, redeemCodes } from '../lib/db/schema-redeem'
import { failText, groupStats, listLines, upstreamHealth } from '../lib/db/queries/ops-lines'
import { batchSummaries, cardTotals } from '../lib/billing/redeem'

async function main() {
  assert.equal(failText('auto_released:1234: 上游返回 HTTP 500'), '上游返回 HTTP 500')
  assert.equal(failText('upstream_http_429'), '上游返回 HTTP 429（限流）'); assert.equal(failText('upstream_http_503: 任务处理失败，上游编号 abc12345'), '上游返回 HTTP 503（繁忙）：任务处理失败，上游编号 abc12345'); assert.equal(failText('not_sent: ECONNREFUSED'), '没连上上游：ECONNREFUSED')
  assert.equal(failText('unknown: 今日自动退回额度已用完；超时'), '今日自动退回额度已用完；超时'); assert.equal(failText(null), '没有记录原因')

  const s = randomUUID().slice(0, 8), origin = `https://${s}.example.com`, idle = `https://idle-${s}.example.com`, g1 = 'lines-a-' + s, g2 = 'lines-b-' + s
  const [u] = await db.insert(S.users).values({ email: `lines-${s}@test.local` }).returning()
  const cards0 = await cardTotals()
  const mk = (n: string, status: string) => ({ modelId: `lines-${n}-${s}`, upstreamId: 'x', displayName: n, productGroup: 'unassigned', status, priceVersion: 2, listInput: 0, listOutput: 0, listCacheRead: 0, listCacheWrite: 0, upstreamCny: {} })
  const ms = await db.insert(S.models).values([mk('on', 'active'), mk('off', 'disabled'), mk('stale', 'active'), mk('none', 'disabled')]).returning()
  const [on, off, stale, none] = ms
  try {
    // —— 路由情况 ——
    await db.insert(S.productGroupSettings).values([{ groupId: g1, displayName: 'A', status: 'live', protocol: 'openai', ratio: 1 }, { groupId: g2, displayName: 'B', status: 'pending', protocol: 'openai', ratio: 1 }])
    const config = (mode: 'real' | 'mock', o = origin) => ({ mode, provider: 'p', origin: o, upstreamGroup: 'g', upstreamModel: 'm', channelId: 1, protocol: 'openai' as const, authStyle: 'bearer' as const, credentialRef: 'YUNMENG_ROUTE_KEY_X', costs: { input: '1', output: '1', cacheRead: null, cacheWrite: null }, evidence: '测试数据' })
    const route = (m: string, group: string, status: string, priceVersion = 2, mode: 'real' | 'mock' = 'real', o = origin) => ({ modelRowId: m, productGroup: group, status, priceVersion, config: config(mode, o), actorId: u.id })
    await db.insert(S.modelRoutes).values([route(on.id, g1, 'live'), route(on.id, g2, 'live'), route(off.id, g1, 'suspended'), route(stale.id, g1, 'live', 1), route(stale.id, g2, 'draft', 2, 'mock')])
    await db.insert(S.apiKeys).values([['1', 'active'], ['2', 'active'], ['3', 'disabled']].map(([n, status]) => ({ userId: u.id, name: n, keyHash: s + n, keyPrefix: s + n, productGroup: g1, status })))
    const lines = (await listLines()).filter(l => ms.some(m => m.id === l.modelRowId)), state = (m: string, g: string) => lines.find(l => l.modelRowId === m && l.group === g)?.state
    // 分组还没在售、价格版本对不上的，路由在线客户也用不了
    assert.deepEqual([state(on.id, g1), state(on.id, g2), state(off.id, g1), state(stale.id, g1), state(stale.id, g2), state(none.id, g1)], ['live', 'broken', 'suspended', 'broken', 'mock', undefined])
    const stats = await groupStats()
    assert.deepEqual(stats(g1), { live: 1, off: 2, keys: 2, users: 1 }); assert.deepEqual(stats(g2), { live: 0, off: 2, keys: 0, users: 0 })

    // —— 上游情况 ——
    const now = Date.now(), H = 3600_000
    const req = (over: { status: string; reason?: string | null; ago?: number; seconds?: number; sent?: boolean; mode?: string; model?: string }) => {
      const at = new Date(now - (over.ago ?? 1) * H)
      return { requestId: randomUUID(), userId: u.id, keyId: randomUUID(), checkId: randomUUID(), snapshot: { modelId: over.model ?? 'm1' } as never, route: { mode: over.mode ?? 'real', origin } as never, maxInput: 1, maxOutput: 1, reservedMicroCny: 0, status: over.status, reason: over.reason ?? null, createdAt: at, dispatchedAt: over.sent === false ? null : at, updatedAt: new Date(at.getTime() + (over.seconds ?? 1) * 1000) }
    }
    await db.insert(S.requestBudgets).values([
      req({ status: 'settled', seconds: 2 }), req({ status: 'settled', seconds: 4 }), req({ status: 'settled', seconds: 60, ago: 48, model: 'm2' }),
      req({ status: 'review', reason: 'metered: 超过预占', seconds: 9000 }), // 上游给了完整用量，算成功，但用时不算
      req({ status: 'settled', reason: 'unknown: 超时', seconds: 9000, ago: 30 }), // 当时失败，后来人工按用量结算
      req({ status: 'released', reason: 'upstream_http_429', ago: 0.5 }), req({ status: 'released', reason: 'auto_released:5: 上游返回 HTTP 500', ago: 3 }),
      // 下面都不算
      req({ status: 'released', reason: 'upstream_http_400' }), req({ status: 'pending' }), req({ status: 'released', reason: 'not_dispatched', sent: false }),
      req({ status: 'released', reason: 'auto_released:5: 请求中断，未结束（服务重启）' }), req({ status: 'settled', mode: 'mock' }), req({ status: 'released', reason: 'upstream_http_503', ago: 24 * 8 }),
    ])
    const up: UnitUpstream = { provider: 'p', origin, upstreamModel: 'x', credentialRef: 'x', authStyle: 'bearer' }
    await db.insert(unitModels).values([{ modelId: 'img-' + s, kind: 'image', unit: 'image', prices: { 标准: '1' }, upstream: up, status: 'live', actorId: 'x' }, { modelId: 'vid-' + s, kind: 'video', unit: 'second', prices: { 标准: '1' }, upstream: { ...up, origin: idle }, status: 'live', actorId: 'x' }])
    const unit = (modelId: string, status: string, reason: string | null, seconds = 1) => ({ requestId: randomUUID(), userId: u.id, keyId: randomUUID(), modelId, version: 1, variant: '标准', units: 1, heldMicroCny: 0, status, reason, upstreamRoute: up, createdAt: new Date(now - H), updatedAt: new Date(now - H + seconds * 1000) })
    await db.insert(unitCharges).values([unit('img-' + s, 'settled', '1 个单位', 6), unit('vid-' + s, 'settled', '5 个单位', 5000), unit('vid-' + s, 'refunded', '上游生成失败'), unit('img-' + s, 'refunded', '上游拒绝 400')])

    const all = await upstreamHealth(now), h = all.find(x => x.origin === origin)!
    // 成功：3 笔结算 + 1 笔 metered + 图片 + 视频 = 6；失败：人工结算、429、500、视频失败 = 4
    assert.deepEqual([h.requests, h.ok, h.day.requests, h.day.ok], [10, 6, 8, 5])
    assert.equal(h.p50, 5) // 2、4、6、60 秒的中位数；视频和对账过的不算
    assert.equal(h.failReason, '上游返回 HTTP 429（限流）'); assert.equal(Math.round((now - h.failedAt!.getTime()) / 60_000), 30)
    assert.equal(h.lines, 2) // 一条能用的 Token 路由 + 一个在售的图片模型
    const m = (n: string) => h.models.find(x => x.model === n)!
    assert.deepEqual([m('m2').requests, m('m2').ok, m('m2').day.requests, m('m2').failedAt], [1, 1, 0, null])
    assert.deepEqual([m('vid-' + s).p50, m('img-' + s).requests], [null, 1])
    const quiet = all.find(x => x.origin === idle)!; assert.deepEqual([quiet.requests, quiet.lines, quiet.p50], [0, 1, null]) // 在用但没请求，也要列出来

    // —— 卡密汇总 ——
    const [b] = await db.insert(redeemBatches).values({ amountMicroCny: 10_000_000, count: 5, note: s, createdBy: u.id, expiresAt: null }).returning()
    const past = new Date(now - H)
    await db.insert(redeemCodes).values([['unused', null], ['unused', new Date(now + H)], ['unused', past], ['redeemed', past], ['void', past]].map(([status, expiresAt], i) => ({ batchId: b.id, codeHash: s + i, last4: 'xxxx', amountMicroCny: 10_000_000, status: status as string, expiresAt: expiresAt as Date | null })))
    const t = await cardTotals(), d = (k: keyof typeof t) => [t[k].count - cards0[k].count, t[k].micro - cards0[k].micro]
    assert.deepEqual([d('unused'), d('redeemed'), d('expired'), d('void')], [[2, 20_000_000], [1, 10_000_000], [1, 10_000_000], [1, 10_000_000]])
    const row = (await batchSummaries()).find(x => x.id === b.id)!; assert.deepEqual([row.redeemed, row.voided, row.expired], [1, 1, 1])
    console.log('后台线路和卡密汇总：路由状态、分组统计、上游成功率与用时、卡密四类合计 通过')
  } finally {
    await db.delete(redeemCodes).where(inArray(redeemCodes.batchId, db.select({ id: redeemBatches.id }).from(redeemBatches).where(eq(redeemBatches.createdBy, u.id)))); await db.delete(redeemBatches).where(eq(redeemBatches.createdBy, u.id))
    await db.delete(unitCharges).where(eq(unitCharges.userId, u.id)); await db.delete(unitModels).where(inArray(unitModels.modelId, ['img-' + s, 'vid-' + s]))
    await db.delete(S.requestBudgets).where(eq(S.requestBudgets.userId, u.id)); await db.delete(S.apiKeys).where(eq(S.apiKeys.userId, u.id))
    await db.delete(S.modelRoutes).where(inArray(S.modelRoutes.modelRowId, ms.map(m => m.id))); await db.delete(S.models).where(inArray(S.models.id, ms.map(m => m.id)))
    await db.delete(S.productGroupSettings).where(inArray(S.productGroupSettings.groupId, [g1, g2])); await db.delete(S.users).where(eq(S.users.id, u.id))
  }
}
main().then(() => process.exit(0), e => { console.error(e); process.exit(1) })
