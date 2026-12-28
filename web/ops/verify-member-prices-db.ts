/**
 * 会员价格导入验收（零外网）。
 * 覆盖：规格名对应、逐行核对（缺模型/缺规格/单位/价格顺序/低于进货价/重复/比例）、预览不改数据、
 *      确认后标准价与会员价一起换且模型保持在售、真实路由继续可用、进行中的请求按旧价结算、
 *      手动改价（佣金重算、只改变了的规格、拦截无效价格和并发修改、撤回、没上架的模型、多个模型一起保存）、核对后价格变过则拒绝、重复确认拒绝、撤回恢复原价、GPT 超长请求按真实成本算佣金。
 * 运行：tsx --conditions=react-server ops/verify-member-prices-db.ts
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
const suffix = randomUUID().slice(0, 8), GPT = 'gpt-price-' + suffix, VIDEO = 'video-price-' + suffix, GROUP = 'price-' + suffix
// 佣金规则用编的数字，真实参数不进仓库
process.env.YUNMENG_COMMISSION_RULES = JSON.stringify({ start: 0.2, slope: 0.2, share: 0.7, selfInvite: 0.5, min: 0.05, standardBase: 0.4, standardSlope: 0.2, discountSlope: 0, guard: { text: 0.1, image: 0.1, video: 0.1, audio: 0.1 }, discount: { text: 0.8, image: 0.8, video: 0.8, audio: 0.8 }, discountBySpec: {} })
process.env.YUNMENG_REFERRAL = 'on'; process.env.YUNMENG_LIVE_GATEWAY = 'on'; process.env.YUNMENG_ROUTE_KEY_PRICE = 'sk-fixture'
process.env.YUNMENG_EGRESS_ALLOWLIST = JSON.stringify([{ provider: 'fixture', origin: 'https://price.fixture.test', protocol: 'openai', authStyle: 'bearer' }])

const HEAD = ['模型名称', '规格名称', '计费单位', '云梦成本价', '标准会员售价', '高级会员售价', '企业合作售价', '标准会员佣金比例', '高级会员佣金比例', '是否参与邀请佣金']
async function main() {
  const { db } = await import('../lib/db')
  const S = await import('../lib/db/schema')
  const M = await import('../lib/pricing/member-import')
  const { createXlsx } = await import('../lib/pricing/excel/xlsx')
  const { modelRates } = await import('../lib/pricing/member-prices')
  const { listTierRows } = await import('../lib/pricing/tier-view')
  const { resolveRoute } = await import('../lib/gateway/route-store')
  const { reserveMockBudget, claimMockDispatch } = await import('../lib/gateway/budget')
  const { recordCnyUsage, chargeItems } = await import('../lib/gateway/meter')
  const U = await import('../lib/billing/unit')

  assert.deepEqual(['1K', '带参考视频 4K', '不带参考视频 1080P', '带参考视频（元 / 秒）', '不带参考视频（元 / 秒）', '标准（元 / 千字符）', '带参考视频 480P'].map(M.specVariant), ['1K', '2160p 有参考', '1080p', '有参考', '标准', '标准', '480p 有参考'])

  const uids: string[] = [], extra: string[] = []
  const mk = async (name: string, more: Partial<typeof S.users.$inferInsert> = {}) => { const [u] = await db.insert(S.users).values({ email: name + '-' + suffix + '@test.local', ...more }).returning(); uids.push(u.id); return u }
  const admin = await mk('admin', { role: 'admin' }), agent = await mk('agent', { priceTier: 'agent' }), friend = await mk('friend', { invitedBy: agent.id })
  const old = { input: '10.000000', output: '50.000000', cacheRead: '1.000000', cacheWrite: null }, costs = { input: '5.000000', output: '20.000000', cacheRead: '0.500000', cacheWrite: null }
  const upstream = { provider: 'fixture', origin: 'https://price.fixture.test', upstreamModel: 'v', credentialRef: 'YUNMENG_ROUTE_KEY_PRICE', authStyle: 'bearer' as const }
  await db.insert(S.productGroupSettings).values({ groupId: GROUP, ratio: 1, status: 'live', protocol: 'openai' })
  const [model] = await db.insert(S.models).values({ modelId: GPT, upstreamId: GPT, displayName: GPT, productGroup: GROUP, contextWindow: 1_000_000, status: 'active', priceVersion: 1, publicPreviewVersion: 1, maxPricedPromptTokens: 272_000, sellInputCny: old.input, sellOutputCny: old.output, sellCacheReadCny: old.cacheRead, listInput: 0, listOutput: 0, listCacheRead: 0, listCacheWrite: 0, upstreamCny: {} }).returning()
  await db.insert(S.modelPriceHistory).values({ modelRowId: model.id, version: 1, prices: old, maxPromptTokens: 272_000, changedBy: 'fixture' })
  const [check] = await db.insert(S.modelPublishChecks).values({ modelRowId: model.id, priceVersion: 1, productGroup: GROUP, upstreamModel: 'g', upstreamGroup: 'default', channelId: 1, costs, prices: old, maxPromptTokens: 272_000, contextWindow: 1_000_000, evidence: 'fixture', actorId: admin.id, source: 'live', status: 'live_approved', expiresAt: new Date(), approvedAt: new Date() }).returning()
  const [route] = await db.insert(S.modelRoutes).values({ modelRowId: model.id, productGroup: GROUP, revision: 3, priceVersion: 1, checkId: check.id, status: 'live', actorId: admin.id, config: { mode: 'real', provider: 'fixture', origin: upstream.origin, upstreamGroup: 'default', upstreamModel: 'g', channelId: 1, protocol: 'openai', authStyle: 'bearer', credentialRef: upstream.credentialRef, costs, evidence: 'fixture' } }).returning()
  await db.insert(S.unitModels).values({ modelId: VIDEO, kind: 'video', unit: 'second', prices: { '720p': '1', '2160p 有参考': '4' }, costs: { '720p': '0.5', '2160p 有参考': '3' }, status: 'live', actorId: admin.id, upstream })
  try {
    const [ka, kf] = await Promise.all([agent, friend].map(async u => (await db.insert(S.apiKeys).values({ userId: u.id, name: 'f', keyHash: randomUUID(), productGroup: GROUP }).returning())[0]))
    for (const u of [agent, friend]) await db.insert(S.creditLedger).values({ userId: u.id, deltaMicroCny: 1_000_000_000, type: 'topup' })
    const reserve = async (u: { id: string }, k: { id: string }) => {
      const r = await resolveRoute({ userId: u.id, keyId: k.id, modelId: GPT, protocol: 'openai' }), requestId = randomUUID()
      const { budget } = await reserveMockBudget({ requestId, userId: u.id, keyId: k.id, checkId: r.checkId, maxInput: 272_000, maxOutput: 1000, binding: { id: r.bindingId, revision: r.revision } })
      await claimMockDispatch(u.id, requestId)
      return (input: number, more = {}) => recordCnyUsage({ requestId, userId: u.id, keyId: k.id, requestedModel: GPT, snapshot: budget.snapshot, requireBudget: true, ...more }, { input, output: 0, cacheRead: 0, cacheWrite: 0 })
    }
    const good = [
      [GPT, '输入', '元/百万 token', '5', '12', '9.5', '8', '0.14', '0.23', '是'], [GPT, '输出', '元/百万 token', '20', '40', '35', '', '0.1', '0.2', '是'],
      [VIDEO, '不带参考视频 720P', '元/秒（按成片）', '0.6', '1.2', '1', '0.9', '0.1', '0.2', '是'], [VIDEO, '带参考视频 4K', '元/秒（按成片）', '3', '4', '3.8', '3.5', '0.1', '0.2', '否'],
    ]
    const preview = (rows: string[][]) => M.previewMemberPrices(createXlsx([['标题'], HEAD, ...rows]), 'fixture.xlsx', admin.id)
    // ── 每种错误都拦住 ──
    const bad = async (row: string[], re: RegExp) => { const p = await preview([row]); assert.match(p.rows[0].errors.join('；'), re); await assert.rejects(() => M.commitMemberPrices(p.id, admin.id), /不能导入/) }
    const swap = (i: number, v: string, base = good[0]) => base.map((x, j) => j === i ? v : x)
    await bad(swap(0, 'nope-' + suffix), /没有在售/); await bad(swap(1, '缓存写入'), /没有这个规格/); await bad(swap(2, '元/张'), /计费单位/); await bad(swap(4, '9'), /高级价高于标准价/); await bad(swap(6, '11'), /企业价高于高级价/)
    await bad(swap(6, '5'), /不高于网站进货价/); await bad(swap(4, 'abc'), /标准价无效/); await bad(swap(4, '0'), /标准价无效/); await bad(swap(7, '0.3'), /低于标准会员/); await bad(swap(8, '0.8'), /超过 50%/); await bad(swap(9, ''), /是或否/)
    assert.match((await preview([good[0], good[0]])).rows[1].errors.join(), /重复/)
    await assert.rejects(() => preview([]), /没有价格/); await assert.rejects(() => M.previewMemberPrices(createXlsx([['模型名称', '标准会员售价']]), 'x.xlsx', admin.id), /表头缺少/)
    assert.deepEqual(await modelRates(GPT), {}) // 预览不改数据

    const p = await preview(good); assert.ok(p.rows.every(r => !r.errors.length)); assert.ok(p.missing.includes(GPT + ' 缓存输入')); assert.match(p.rows[1].warnings.join(), /没有企业价/); assert.match(p.rows[2].warnings.join(), /进货价/)
    // 换价前发出的请求，换价后按旧价结算
    const inflight = await reserve(agent, ka)
    await assert.rejects(() => M.commitMemberPrices(p.id, agent.id), /未授权/); assert.equal(await M.commitMemberPrices(p.id, admin.id), 4); await assert.rejects(() => M.commitMemberPrices(p.id, admin.id), /处理过/)
    assert.equal((await inflight(100_000)).revenueMicroCny, 1_000_000)
    const [m2] = await db.select().from(S.models).where(eq(S.models.id, model.id)); assert.deepEqual([m2.status, m2.priceVersion, m2.publicPreviewVersion, Number(m2.sellInputCny), Number(m2.sellOutputCny), Number(m2.sellCacheReadCny), m2.sellCacheWriteCny], ['active', 2, 2, 12, 40, 1, null])
    const [r2] = await db.select().from(S.modelRoutes).where(eq(S.modelRoutes.id, route.id)); assert.deepEqual([r2.status, r2.revision, r2.priceVersion], ['live', 4, 2])
    const [v2] = await db.select().from(S.unitModels).where(eq(S.unitModels.modelId, VIDEO)); assert.deepEqual([v2.status, v2.version, v2.prices], ['live', 2, { '720p': '1.200000', '2160p 有参考': '4' }]); assert.equal(Number(v2.costs!['720p']), 0.5) // 进货价不改
    assert.equal((await modelRates(VIDEO))['2160p 有参考'].agentBps, 0) // 不参与邀请佣金
    // ── 新请求走新价：高级会员 9.5，标准会员 12 ──
    assert.equal((await (await reserve(agent, ka))(100_000)).revenueMicroCny, 950_000)
    const f1 = await reserve(friend, kf); assert.equal((await f1(100_000)).revenueMicroCny, 1_200_000)
    let [c] = await db.select().from(S.commissions).where(eq(S.commissions.inviteeId, friend.id)); assert.equal(c.amountMicroCny, Math.floor((1_200_000 - 500_000 - 36_000) * 0.23))
    // GPT 超过 27.2 万：佣金按 2 倍进货价算
    const f2 = await reserve(friend, kf); assert.equal((await f2(300_000, { inputBound: 400_000 })).revenueMicroCny, 3_600_000)
    ;[c] = (await db.select().from(S.commissions).where(eq(S.commissions.inviteeId, friend.id))).filter(x => x.revenueMicroCny === 3_600_000); assert.equal(c.costMicroCny, 3_000_000); assert.equal(c.amountMicroCny, Math.floor((3_600_000 - 3_000_000 - 108_000) * 0.23))
    const snap = { modelId: GPT, version: 1, prices: old, cost: costs, costGroup: 'x', maxPromptTokens: 272_000 }
    assert.deepEqual(chargeItems(snap, { input: 0, output: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0 }, true).map(x => [x.item, x.cost]), [['cacheRead', 1_000_000], ['output', 30_000_000]])
    const h = await U.holdUnits({ requestId: randomUUID(), userId: agent.id, keyId: ka.id, modelId: VIDEO, version: 2, variant: '720p', units: 5 }); assert.equal(h.amount, 5_000_000)

    // ── 手动改价：只处理变了的规格，佣金比例按新价格重算，能单独撤回 ──
    const { commissionBps, commissionRules } = await import('../lib/partner/commission-rate'), rules = commissionRules()!
    const calc = (standard: number, agent: number, cost: number) => commissionBps({ category: 'text', variant: 'input', standard, agent, cost, feeBps: 300 }, rules)
    assert.deepEqual(calc(10, 5, 4), { agentBps: 3100, standardBps: 1500 }) // ① 20% + 20% × 57%
    assert.deepEqual(calc(10, 9, 4), { agentBps: 800, standardBps: 400 }) // ③ 高级价让得少，佣金跟着降
    for (const x of [calc(10, 10, 4), calc(10, 9.9, 9.5), calc(4, 4, 5)]) assert.deepEqual(x, { agentBps: 0, standardBps: 0 })
    assert.equal(commissionRules('{}'), null); assert.equal(commissionRules(''), null)
    const before = await modelRates(GPT), seen = (v: string) => ({ standard: before[v].standard, agent: before[v].agent, channel: before[v].channel })
    const edit = (more: object, who = admin.id) => M.editMemberPrices([{ modelId: GPT, variant: 'input', seen: seen('input'), standard: '15', agent: '11', channel: '9', ...more }, { modelId: GPT, variant: 'output', seen: seen('output'), standard: '40', agent: '35', channel: '' }], who)
    await assert.rejects(() => edit({}, agent.id), /未授权/); await assert.rejects(() => edit({ agent: '16' }), /高级价高于标准价/); await assert.rejects(() => edit({ channel: '5' }), /不高于网站进货价/); await assert.rejects(() => edit({ standard: 'abc' }), /大于 0/); await assert.rejects(() => edit({ standard: '5.2', agent: '5.1', channel: '' }), /5% 毛利/)
    await assert.rejects(() => edit({ seen: { ...seen('input'), agent: '9' } }), /刚刚被改过/); await assert.rejects(() => edit({ standard: '12', agent: '9.5', channel: '8' }), /没有变化/); await assert.rejects(() => edit({ variant: 'nope' }), /规格变过/)
    assert.deepEqual(await modelRates(GPT), before)
    assert.equal(await edit({}), 1)
    const after = await modelRates(GPT), want = calc(15, 11, 5)
    assert.deepEqual(after.output, before.output); assert.deepEqual([after.input.standardBps, after.input.agentBps, Number(after.input.agent), Number(after.input.channel)], [want.standardBps, want.agentBps, 11, 9]); assert.ok(want.agentBps > 0 && want.agentBps !== before.input.agentBps)
    assert.equal((await (await reserve(agent, ka))(100_000)).revenueMicroCny, 1_100_000)
    const manual = (await M.lastMemberImport())!; assert.match(manual.fileName, /手动修改.*输入/); await assert.rejects(() => M.revertMemberPrices(p.id, admin.id), /最近一次/)
    await M.revertMemberPrices(manual.id, admin.id); assert.deepEqual(await modelRates(GPT), before)
    // 按秒模型也能改；两个人同时改只成功一个
    const vb = await modelRates(VIDEO), ve = (s: string) => M.editMemberPrices([{ modelId: VIDEO, variant: '720p', seen: { standard: vb['720p'].standard, agent: vb['720p'].agent, channel: vb['720p'].channel }, standard: s, agent: '1', channel: '0.9' }], admin.id)
    const race = await Promise.allSettled([ve('1.4'), ve('1.5')]); assert.equal(race.filter(r => r.status === 'fulfilled').length, 1)
    await M.revertMemberPrices((await M.lastMemberImport())!.id, admin.id); assert.deepEqual(await modelRates(VIDEO), vb)
    await db.update(S.unitModels).set({ version: 2, prices: v2.prices }).where(eq(S.unitModels.modelId, VIDEO))

    // ── 没上架的模型：也列出来、也能改，改价不会上架；和在售模型一起保存、一起撤回 ──
    const DRAFT = 'draft-' + suffix, NEW = 'new-' + suffix, IMG = 'img-' + suffix; extra.push(DRAFT, NEW, IMG)
    const base = { productGroup: GROUP, contextWindow: 1_000_000, status: 'disabled', listInput: 0, listOutput: 0, listCacheRead: 0, listCacheWrite: 0, upstreamCny: {} }
    const [d1] = await db.insert(S.models).values({ ...base, modelId: DRAFT, upstreamId: DRAFT, displayName: DRAFT, priceVersion: 1, sellInputCny: '10', sellOutputCny: '50' }).returning()
    await db.insert(S.models).values({ ...base, modelId: NEW, upstreamId: NEW, displayName: NEW })
    await db.insert(S.modelRoutes).values({ modelRowId: d1.id, productGroup: GROUP, priceVersion: 1, status: 'suspended', actorId: admin.id, config: { ...route.config, costs: { ...costs, input: '4' } } })
    await db.insert(S.unitModels).values({ modelId: IMG, kind: 'image', unit: 'image', prices: { '1K': '0.3' }, status: 'draft', actorId: admin.id })
    const listed = async (id: string) => (await listTierRows()).filter(r => r.modelId === id)
    assert.deepEqual((await listed(DRAFT)).map(r => [r.variant, r.live, Number(r.standard), r.cost, r.member]), [['input', false, 10, '4.000000', null], ['output', false, 50, '20.000000', null]])
    assert.deepEqual((await listed(NEW)).map(r => [r.variant, r.standard]), [['input', null], ['output', null], ['cacheRead', null], ['cacheWrite', null]]); assert.equal((await listed(IMG))[0].cost, null); assert.equal((await listed(GPT))[0].live, true)
    const none = { standard: null, agent: null, channel: null }, line = (modelId: string, variant: string, standard: string | null, to: [string, string, string]) => ({ modelId, variant, seen: { ...none, standard }, standard: to[0], agent: to[1], channel: to[2] })
    await assert.rejects(() => M.editMemberPrices([line(DRAFT, 'input', '10', ['12', '3', ''])], admin.id), /不高于网站进货价/); await assert.rejects(() => M.editMemberPrices([line(IMG, '1K', '0.3', ['0.3', '0.4', ''])], admin.id), /高级价高于标准价/)
    await assert.rejects(() => M.editMemberPrices([line(NEW, 'input', null, ['3', '', ''])], admin.id), /一起填/)
    // 有一个模型不行，整批都不改
    await assert.rejects(() => M.editMemberPrices([line(DRAFT, 'input', '10', ['12', '9', '8']), line(IMG, '1K', '0.9', ['0.3', '0.2', ''])], admin.id), /刚刚被改过/); assert.deepEqual(await modelRates(DRAFT), {})
    const g = await modelRates(GPT)
    assert.equal(await M.editMemberPrices([line(IMG, '1K', '0.3', ['0.4', '0.3', '0.2']), line(DRAFT, 'input', '10', ['12', '6', '5']), line(NEW, 'input', null, ['3', '', '']), line(NEW, 'output', null, ['9', '8', '']), { modelId: GPT, variant: 'input', seen: { standard: g.input.standard, agent: g.input.agent, channel: g.input.channel }, standard: '13', agent: '9', channel: '8' }], admin.id), 5)
    const row = async (id: string) => (await db.select().from(S.models).where(eq(S.models.modelId, id)))[0], img = async () => (await db.select().from(S.unitModels).where(eq(S.unitModels.modelId, IMG)))[0]
    assert.deepEqual([(await row(DRAFT)).status, Number((await row(DRAFT)).sellInputCny), Number((await row(DRAFT)).sellOutputCny), (await row(DRAFT)).priceVersion], ['disabled', 12, 50, 2]); assert.deepEqual([(await row(NEW)).status, Number((await row(NEW)).sellInputCny)], ['disabled', 3]); assert.deepEqual([(await img()).status, Number((await img()).prices['1K'])], ['draft', 0.4])
    assert.equal((await modelRates(DRAFT)).input.agentBps, calc(12, 6, 4).agentBps); assert.equal((await modelRates(IMG))['1K'].agentBps, 0); assert.equal(Number((await modelRates(NEW)).input.agent), 3); assert.equal((await row(GPT)).status, 'active'); assert.equal(Number((await modelRates(GPT)).input.agent), 9)
    // 后来填了进货价：原价也能重算佣金
    await db.update(S.unitModels).set({ costs: { '1K': '0.1' } }).where(eq(S.unitModels.modelId, IMG))
    const again = { ...line(IMG, '1K', '0.4', ['0.4', '0.3', '0.2']), seen: { standard: '0.4', agent: '0.3', channel: '0.2' } }
    assert.equal(await M.editMemberPrices([again], admin.id), 1); assert.ok((await modelRates(IMG))['1K'].agentBps > 0); await assert.rejects(() => M.editMemberPrices([again], admin.id), /没有变化/)
    for (let i = 0; i < 2; i++) await M.revertMemberPrices((await M.lastMemberImport())!.id, admin.id)
    assert.deepEqual([Number((await row(DRAFT)).sellInputCny), (await row(NEW)).sellInputCny, Number((await img()).prices['1K']), await modelRates(IMG), await modelRates(NEW)], [10, null, 0.3, {}, {}]); assert.deepEqual(await modelRates(GPT), g)
    // 导入价格表仍然只认在售模型
    assert.match((await preview([swap(0, DRAFT)])).rows[0].errors.join(), /没有在售/)

    // ── 核对之后有人改过价：整批拒绝，什么都不改 ──
    const m2after = (await db.select().from(S.models).where(eq(S.models.id, model.id)))[0].priceVersion
    const stale = await preview(good.map(r => swap(4, r === good[2] ? '1.3' : r[4], r))); await db.update(S.unitModels).set({ prices: { '720p': '1.25', '2160p 有参考': '4' } }).where(eq(S.unitModels.modelId, VIDEO))
    await assert.rejects(() => M.commitMemberPrices(stale.id, admin.id), /刚刚变过/); await assert.rejects(() => M.revertMemberPrices(p.id, admin.id), /刚刚变过/)
    assert.equal((await db.select().from(S.models).where(eq(S.models.id, model.id)))[0].priceVersion, m2after)
    await db.update(S.unitModels).set({ prices: v2.prices }).where(eq(S.unitModels.modelId, VIDEO))
    // ── 撤回：三档都回到导入前，路由仍可用 ──
    assert.equal((await M.lastMemberImport())!.id, p.id); await M.revertMemberPrices(p.id, admin.id); await assert.rejects(() => M.revertMemberPrices(p.id, admin.id), /最近一次/)
    assert.deepEqual(await modelRates(GPT), {}); assert.equal((await (await reserve(agent, ka))(100_000)).revenueMicroCny, 1_000_000)
    assert.equal(Number((await db.select().from(S.unitModels).where(eq(S.unitModels.modelId, VIDEO)))[0].prices['720p']), 1)
    console.log('会员价格导入：核对、手动改价、在售换价、进行中请求、并发改价、撤回与超长请求佣金通过')
  } finally {
    await db.delete(S.memberPriceBatches).where(eq(S.memberPriceBatches.actorId, admin.id)); await db.delete(S.memberPrices).where(inArray(S.memberPrices.modelId, [GPT, VIDEO, ...extra]))
    if (extra.length) {
      const ids = (await db.select({ id: S.models.id }).from(S.models).where(inArray(S.models.modelId, extra))).map(r => r.id)
      if (ids.length) { await db.delete(S.modelRoutes).where(inArray(S.modelRoutes.modelRowId, ids)); await db.delete(S.modelPriceHistory).where(inArray(S.modelPriceHistory.modelRowId, ids)); await db.delete(S.models).where(inArray(S.models.id, ids)) }
      await db.delete(S.unitModels).where(inArray(S.unitModels.modelId, extra))
    }
    await db.delete(S.commissions).where(inArray(S.commissions.inviterId, uids))
    for (const t of [S.requestBudgets, S.usageCharges, S.unitCharges, S.usageDaily, S.creditLedger, S.apiKeys]) await db.delete(t).where(inArray(t.userId, uids))
    await db.delete(S.modelRouteHistory).where(eq(S.modelRouteHistory.bindingId, route.id)); await db.delete(S.modelRoutes).where(eq(S.modelRoutes.id, route.id)); await db.delete(S.modelPublishChecks).where(eq(S.modelPublishChecks.modelRowId, model.id)); await db.delete(S.modelPriceHistory).where(eq(S.modelPriceHistory.modelRowId, model.id)); await db.delete(S.models).where(eq(S.models.id, model.id))
    await db.delete(S.unitModels).where(eq(S.unitModels.modelId, VIDEO)); await db.delete(S.productGroupSettings).where(eq(S.productGroupSettings.groupId, GROUP)); await db.delete(S.users).where(inArray(S.users.id, uids))
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
