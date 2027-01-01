/**
 * 售价验收（零外网）：每个规格一个售价，所有用户同价。
 * 覆盖：规格名对应、逐行核对（缺模型/缺规格/单位/毛利/重复/旧表头）、预览不改数据、确认后模型保持在售且路由可用、
 *      以前的会员等级和会员价不再起作用、进行中的请求按旧价结算、手动改价（并发、没上架的模型、多个一起保存）、撤回。
 * 运行：tsx --conditions=react-server ops/verify-prices-db.ts
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
const suffix = randomUUID().slice(0, 8), GPT = 'gpt-price-' + suffix, VIDEO = 'video-price-' + suffix, GROUP = 'price-' + suffix
process.env.YUNMENG_REFERRAL = 'on'; process.env.YUNMENG_LIVE_GATEWAY = 'on'; process.env.YUNMENG_ROUTE_KEY_PRICE = 'sk-fixture'
process.env.YUNMENG_EGRESS_ALLOWLIST = JSON.stringify([{ provider: 'fixture', origin: 'https://price.fixture.test', protocol: 'openai', authStyle: 'bearer' }])

const HEAD = ['模型名称', '规格名称', '计费单位', '云梦成本价', '售价']
async function main() {
  const { db } = await import('../lib/db')
  const S = await import('../lib/db/schema')
  const M = await import('../lib/pricing/price-import')
  const { createXlsx } = await import('../lib/pricing/excel/xlsx')
  const { listPriceRows } = await import('../lib/pricing/price-list')
  const { resolveRoute } = await import('../lib/gateway/route-store')
  const { reserveMockBudget, claimMockDispatch } = await import('../lib/gateway/budget')
  const { recordCnyUsage } = await import('../lib/gateway/meter')
  const U = await import('../lib/billing/unit')
  const { commissionRates } = await import('../lib/partner/rates')

  assert.deepEqual(['1K', '带参考视频 4K', '不带参考视频 1080P', '带参考视频（元 / 秒）', '不带参考视频（元 / 秒）', '标准（元 / 千字符）', '带参考视频 480P'].map(M.specVariant), ['1K', '2160p 有参考', '1080p', '有参考', '标准', '标准', '480p 有参考'])

  const uids: string[] = [], extra: string[] = []
  const mk = async (name: string, more: Partial<typeof S.users.$inferInsert> = {}) => { const [u] = await db.insert(S.users).values({ email: name + '-' + suffix + '@test.local', ...more }).returning(); uids.push(u.id); return u }
  const admin = await mk('admin', { role: 'admin' }), plain = await mk('plain'), vip = await mk('vip', { priceTier: 'channel', invitedBy: plain.id })
  const old = { input: '10.000000', output: '50.000000', cacheRead: '1.000000', cacheWrite: null }, costs = { input: '5.000000', output: '20.000000', cacheRead: '0.500000', cacheWrite: null }
  const upstream = { provider: 'fixture', origin: 'https://price.fixture.test', upstreamModel: 'v', credentialRef: 'YUNMENG_ROUTE_KEY_PRICE', authStyle: 'bearer' as const }
  await db.insert(S.productGroupSettings).values({ groupId: GROUP, ratio: 1, status: 'live', protocol: 'openai' })
  const [model] = await db.insert(S.models).values({ modelId: GPT, upstreamId: GPT, displayName: GPT, productGroup: GROUP, contextWindow: 1_000_000, status: 'active', priceVersion: 1, publicPreviewVersion: 1, maxPricedPromptTokens: 272_000, sellInputCny: old.input, sellOutputCny: old.output, sellCacheReadCny: old.cacheRead, listInput: 0, listOutput: 0, listCacheRead: 0, listCacheWrite: 0, upstreamCny: {} }).returning()
  await db.insert(S.modelPriceHistory).values({ modelRowId: model.id, version: 1, prices: old, maxPromptTokens: 272_000, changedBy: 'fixture' })
  const [check] = await db.insert(S.modelPublishChecks).values({ modelRowId: model.id, priceVersion: 1, productGroup: GROUP, upstreamModel: 'g', upstreamGroup: 'default', channelId: 1, costs, prices: old, maxPromptTokens: 272_000, contextWindow: 1_000_000, evidence: 'fixture', actorId: admin.id, source: 'live', status: 'live_approved', expiresAt: new Date(), approvedAt: new Date() }).returning()
  const [route] = await db.insert(S.modelRoutes).values({ modelRowId: model.id, productGroup: GROUP, revision: 3, priceVersion: 1, checkId: check.id, status: 'live', actorId: admin.id, config: { mode: 'real', provider: 'fixture', origin: upstream.origin, upstreamGroup: 'default', upstreamModel: 'g', channelId: 1, protocol: 'openai', authStyle: 'bearer', credentialRef: upstream.credentialRef, costs, evidence: 'fixture' } }).returning()
  await db.insert(S.unitModels).values({ modelId: VIDEO, kind: 'video', unit: 'second', prices: { '720p': '1', '2160p 有参考': '4' }, costs: { '720p': '0.5', '2160p 有参考': '3' }, status: 'live', actorId: admin.id, upstream })
  try {
    await db.insert(S.memberPrices).values([[GPT, 'input'], [VIDEO, '720p']].map(([modelId, variant]) => ({ modelId, variant, standard: '1', agent: '0.7', channel: '0.6', standardBps: 1000, agentBps: 2000, actorId: admin.id })))
    const [kp, kv] = await Promise.all([plain, vip].map(async u => (await db.insert(S.apiKeys).values({ userId: u.id, name: 'f', keyHash: randomUUID(), productGroup: GROUP }).returning())[0]))
    for (const u of [plain, vip]) await db.insert(S.creditLedger).values({ userId: u.id, deltaMicroCny: 1_000_000_000, type: 'topup' })
    const reserve = async (u: { id: string }, k: { id: string }) => {
      const r = await resolveRoute({ userId: u.id, keyId: k.id, modelId: GPT, protocol: 'openai' }), requestId = randomUUID()
      const { budget } = await reserveMockBudget({ requestId, userId: u.id, keyId: k.id, checkId: r.checkId, maxInput: 272_000, maxOutput: 1000, binding: { id: r.bindingId, revision: r.revision } })
      await claimMockDispatch(u.id, requestId)
      return (input: number) => recordCnyUsage({ requestId, userId: u.id, keyId: k.id, requestedModel: GPT, snapshot: budget.snapshot, requireBudget: true }, { input, output: 0, cacheRead: 0, cacheWrite: 0 })
    }
    const good = [
      [GPT, '输入', '元/百万 token', '5', '8'], [GPT, '输出', '元/百万 token', '20', '40'],
      [VIDEO, '不带参考视频 720P', '元/秒（按成片）', '0.6', '0.9'], [VIDEO, '带参考视频 4K', '元/秒（按成片）', '3', '3.5'],
    ]
    const preview = (rows: string[][]) => M.previewPrices(createXlsx([['标题'], HEAD, ...rows]), 'fixture.xlsx', admin.id)
    const row = async (id: string) => (await db.select().from(S.models).where(eq(S.models.modelId, id)))[0]
    const unit = async (id: string) => (await db.select().from(S.unitModels).where(eq(S.unitModels.modelId, id)))[0]
    const input = async (id: string) => { const v = (await row(id)).sellInputCny; return v === null ? null : Number(v) }
    // ── 每种错误都拦住 ──
    const bad = async (r: string[], re: RegExp) => { const p = await preview([r]); assert.match(p.rows[0].errors.join('；'), re); await assert.rejects(() => M.commitPrices(p.id, admin.id), /不能导入/) }
    const swap = (i: number, v: string, base = good[0]) => base.map((x, j) => j === i ? v : x)
    await bad(swap(0, 'nope-' + suffix), /没有在售/); await bad(swap(1, '缓存写入'), /没有这个规格/); await bad(swap(2, '元/张'), /计费单位/)
    await bad(swap(4, '5'), /不高于网站进货价/); await bad(swap(4, '5.1'), /5% 毛利/); await bad(swap(4, 'abc'), /售价无效/); await bad(swap(4, '0'), /售价无效/)
    assert.match((await preview([good[0], good[0]])).rows[1].errors.join(), /重复/)
    await assert.rejects(() => preview([]), /没有价格/); await assert.rejects(() => M.previewPrices(createXlsx([['模型名称', '售价']]), 'x.xlsx', admin.id), /表头缺少/)
    // 旧的三等级价格表不能再导入，免得误把标准价当售价
    await assert.rejects(() => M.previewPrices(createXlsx([['模型名称', '规格名称', '计费单位', '云梦成本价', '标准会员售价']]), 'old.xlsx', admin.id), /没有找到/)
    assert.equal(await input(GPT), 10) // 预览不改数据

    const p = await preview(good); assert.ok(p.rows.every(r => !r.errors.length)); assert.ok(p.missing.includes(GPT + ' 缓存输入')); assert.match(p.rows[2].warnings.join(), /进货价/)
    // 换价前发出的请求，换价后按旧价结算
    const inflight = await reserve(plain, kp)
    await assert.rejects(() => M.commitPrices(p.id, plain.id), /未授权/); assert.equal(await M.commitPrices(p.id, admin.id), 4); await assert.rejects(() => M.commitPrices(p.id, admin.id), /处理过/)
    assert.equal((await inflight(100_000)).revenueMicroCny, 1_000_000)
    const m2 = await row(GPT); assert.deepEqual([m2.status, m2.priceVersion, m2.publicPreviewVersion, Number(m2.sellInputCny), Number(m2.sellOutputCny), Number(m2.sellCacheReadCny), m2.sellCacheWriteCny], ['active', 2, 2, 8, 40, 1, null])
    const [r2] = await db.select().from(S.modelRoutes).where(eq(S.modelRoutes.id, route.id)); assert.deepEqual([r2.status, r2.revision, r2.priceVersion], ['live', 4, 2])
    const v2 = await unit(VIDEO); assert.deepEqual([v2.status, v2.version, Number(v2.prices['720p']), Number(v2.prices['2160p 有参考'])], ['live', 2, 0.9, 3.5]); assert.equal(Number(v2.costs!['720p']), 0.5) // 进货价不改
    // ── 只有一个售价：以前的企业合作用户、留着的会员价都不再起作用；佣金按新售价的利润算 ──
    for (const [u, k] of [[plain, kp], [vip, kv]] as const) assert.equal((await (await reserve(u, k))(100_000)).revenueMicroCny, 800_000)
    for (const [u, k] of [[plain, kp], [vip, kv]] as const) assert.equal((await U.holdUnits({ requestId: randomUUID(), userId: u.id, keyId: k.id, modelId: VIDEO, version: 2, variant: '720p', units: 5 })).amount, 4_500_000)
    const coms = await db.select().from(S.commissions).where(eq(S.commissions.inviteeId, vip.id)); assert.deepEqual(coms.map(c => c.amountMicroCny), [27_600]) // (0.8 − 0.5 − 0.024) × 10%

    // ── 手动改价：只处理变了的规格，能单独撤回 ──
    const edit = (price: string, more: object = {}, who = admin.id) => M.editPrices([{ modelId: GPT, variant: 'input', seen: '8', price, ...more }, { modelId: GPT, variant: 'output', seen: '40', price: '40' }], who)
    await assert.rejects(() => edit('9', {}, plain.id), /未授权/); await assert.rejects(() => edit('5'), /不高于网站进货价/); await assert.rejects(() => edit('abc'), /大于 0/); await assert.rejects(() => edit('5.2'), /5% 毛利/)
    await assert.rejects(() => edit('9', { seen: '7' }), /刚刚被改过/); await assert.rejects(() => edit('8'), /没有变化/); await assert.rejects(() => edit('9', { variant: 'nope' }), /规格变过/)
    assert.equal(await input(GPT), 8); assert.equal(await edit('9'), 1); assert.equal(await input(GPT), 9)
    assert.equal((await (await reserve(vip, kv))(100_000)).revenueMicroCny, 900_000)
    const manual = (await M.lastPriceChange())!; assert.match(manual.fileName, /手动修改.*输入/); await assert.rejects(() => M.revertPrices(p.id, admin.id), /最近一次/)
    await M.revertPrices(manual.id, admin.id); assert.equal(await input(GPT), 8)
    // 按秒模型也能改；两个人同时改只成功一个
    const ve = (price: string) => M.editPrices([{ modelId: VIDEO, variant: '720p', seen: '0.9', price }], admin.id)
    const race = await Promise.allSettled([ve('1.4'), ve('1.5')]); assert.equal(race.filter(r => r.status === 'fulfilled').length, 1)
    await M.revertPrices((await M.lastPriceChange())!.id, admin.id); assert.equal(Number((await unit(VIDEO)).prices['720p']), 0.9)
    const tokenRace = await Promise.allSettled([edit('9'), edit('9.5')]); assert.equal(tokenRace.filter(r => r.status === 'fulfilled').length, 1)
    await M.revertPrices((await M.lastPriceChange())!.id, admin.id); assert.equal(await input(GPT), 8)

    // ── 没上架的模型：也列出来、也能改，改价不会上架；和在售模型一起保存、一起撤回 ──
    const DRAFT = 'draft-' + suffix, NEW = 'new-' + suffix, IMG = 'img-' + suffix; extra.push(DRAFT, NEW, IMG)
    const base = { productGroup: GROUP, contextWindow: 1_000_000, status: 'disabled', listInput: 0, listOutput: 0, listCacheRead: 0, listCacheWrite: 0, upstreamCny: {} }
    const [d1] = await db.insert(S.models).values({ ...base, modelId: DRAFT, upstreamId: DRAFT, displayName: DRAFT, priceVersion: 1, sellInputCny: '10', sellOutputCny: '50' }).returning()
    await db.insert(S.models).values({ ...base, modelId: NEW, upstreamId: NEW, displayName: NEW })
    await db.insert(S.modelRoutes).values({ modelRowId: d1.id, productGroup: GROUP, priceVersion: 1, status: 'suspended', actorId: admin.id, config: { ...route.config, costs: { ...costs, input: '4' } } })
    await db.insert(S.unitModels).values({ modelId: IMG, kind: 'image', unit: 'image', prices: { '1K': '0.3' }, status: 'draft', actorId: admin.id })
    const listed = async (id: string) => (await listPriceRows()).filter(r => r.modelId === id)
    assert.deepEqual((await listed(DRAFT)).map(r => [r.variant, r.live, Number(r.price), r.cost]), [['input', false, 10, '4.000000'], ['output', false, 50, '20.000000']])
    assert.deepEqual((await listed(NEW)).map(r => [r.variant, r.price]), [['input', null], ['output', null], ['cacheRead', null], ['cacheWrite', null]]); assert.equal((await listed(IMG))[0].cost, null); assert.equal((await listed(GPT))[0].live, true)
    const line = (modelId: string, variant: string, seen: string | null, price: string) => ({ modelId, variant, seen, price })
    await assert.rejects(() => M.editPrices([line(DRAFT, 'input', '10', '3')], admin.id), /不高于网站进货价/)
    await assert.rejects(() => M.editPrices([line(NEW, 'input', null, '3')], admin.id), /一起填/)
    // 有一个模型不行，整批都不改
    await assert.rejects(() => M.editPrices([line(DRAFT, 'input', '10', '12'), line(IMG, '1K', '0.9', '0.4')], admin.id), /刚刚被改过/); assert.equal(await input(DRAFT), 10)
    assert.equal(await M.editPrices([line(IMG, '1K', '0.3', '0.4'), line(DRAFT, 'input', '10', '12'), line(NEW, 'input', null, '3'), line(NEW, 'output', null, '9'), line(GPT, 'input', '8', '13')], admin.id), 5)
    const d = await row(DRAFT); assert.deepEqual([d.status, Number(d.sellInputCny), Number(d.sellOutputCny), d.priceVersion], ['disabled', 12, 50, 2]); assert.deepEqual([(await row(NEW)).status, await input(NEW)], ['disabled', 3])
    const im = await unit(IMG); assert.deepEqual([im.status, Number(im.prices['1K'])], ['draft', 0.4]); assert.deepEqual([(await row(GPT)).status, await input(GPT)], ['active', 13])
    await M.revertPrices((await M.lastPriceChange())!.id, admin.id)
    assert.deepEqual([await input(DRAFT), await input(NEW), Number((await unit(IMG)).prices['1K']), await input(GPT)], [10, null, 0.3, 8])
    // 导入价格表仍然只认在售模型
    assert.match((await preview([swap(0, DRAFT)])).rows[0].errors.join(), /没有在售/)

    // ── 核对之后有人改过价：整批拒绝，什么都不改 ──
    const version = (await row(GPT)).priceVersion, kept = (await unit(VIDEO)).prices
    const stale = await preview(good.map(r => swap(4, r[0] === GPT ? '30' : '5', r)).map((r, i) => i === 1 ? swap(4, '45', r) : r)); await db.update(S.unitModels).set({ prices: { ...kept, '720p': '1.25' } }).where(eq(S.unitModels.modelId, VIDEO))
    await assert.rejects(() => M.commitPrices(stale.id, admin.id), /刚刚变过/); await assert.rejects(() => M.revertPrices(p.id, admin.id), /刚刚变过/)
    assert.equal((await row(GPT)).priceVersion, version)
    await db.update(S.unitModels).set({ prices: kept }).where(eq(S.unitModels.modelId, VIDEO))
    // ── 撤回：回到导入前，路由仍可用 ──
    assert.equal((await M.lastPriceChange())!.id, p.id); await M.revertPrices(p.id, admin.id); await assert.rejects(() => M.revertPrices(p.id, admin.id), /最近一次/)
    assert.equal((await (await reserve(plain, kp))(100_000)).revenueMicroCny, 1_000_000); assert.equal(Number((await unit(VIDEO)).prices['720p']), 1)
    assert.equal((await commissionRates(GPT)).input, 1000) // 改价、撤回都不动佣金比例
    console.log('售价：导入核对、手动改价、在售换价、全员同价、进行中请求、并发改价与撤回通过')
  } finally {
    await db.delete(S.memberPriceBatches).where(eq(S.memberPriceBatches.actorId, admin.id)); await db.delete(S.memberPrices).where(inArray(S.memberPrices.modelId, [GPT, VIDEO, ...extra]))
    if (extra.length) {
      const ids = (await db.select({ id: S.models.id }).from(S.models).where(inArray(S.models.modelId, extra))).map(r => r.id)
      if (ids.length) { await db.delete(S.modelRoutes).where(inArray(S.modelRoutes.modelRowId, ids)); await db.delete(S.modelPriceHistory).where(inArray(S.modelPriceHistory.modelRowId, ids)); await db.delete(S.models).where(inArray(S.models.id, ids)) }
      await db.delete(S.unitModels).where(inArray(S.unitModels.modelId, extra))
    }
    await db.delete(S.commissions).where(inArray(S.commissions.inviteeId, uids))
    for (const t of [S.requestBudgets, S.usageCharges, S.unitCharges, S.usageDaily, S.creditLedger, S.apiKeys]) await db.delete(t).where(inArray(t.userId, uids))
    await db.delete(S.modelRouteHistory).where(eq(S.modelRouteHistory.bindingId, route.id)); await db.delete(S.modelRoutes).where(eq(S.modelRoutes.id, route.id)); await db.delete(S.modelPublishChecks).where(eq(S.modelPublishChecks.modelRowId, model.id)); await db.delete(S.modelPriceHistory).where(eq(S.modelPriceHistory.modelRowId, model.id)); await db.delete(S.models).where(eq(S.models.id, model.id))
    await db.delete(S.unitModels).where(eq(S.unitModels.modelId, VIDEO)); await db.delete(S.productGroupSettings).where(eq(S.productGroupSettings.groupId, GROUP)); await db.delete(S.users).where(inArray(S.users.id, uids))
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
