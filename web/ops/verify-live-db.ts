/**
 * 3A 真实出口与快速连接 ChatGPT 验收（零外网）：
 *   本机 HTTPS 假上游 + 自签证书，域名 api.fixture.test 经测试钩子解析到 127.0.0.1。
 *   覆盖：出口白名单、私网地址拒绝、TLS 证书校验、Key 加密保存、真实探测、审批上线、
 *   开关关闭时拒绝派发、开启后真实派发与结算、改价自动失效、毛利护栏、下线。
 * 运行：tsx --conditions=react-server ops/verify-live-db.ts（加密存储模块标记 server-only）
 */
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:https'

const FIXTURE_KEY = 'sk-fixture-' + randomBytes(8).toString('hex')
process.env.SECRETS_KEK = randomBytes(32).toString('base64')
process.env.YUNMENG_EGRESS_ALLOWLIST = JSON.stringify([{ provider: 'fixture', origin: 'https://api.fixture.test', protocol: 'openai', authStyle: 'bearer', label: '测试上游' }])
delete process.env.YUNMENG_LIVE_GATEWAY

const dir = mkdtempSync(join(tmpdir(), 'yunmeng-tls-'))
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=api.fixture.test', '-addext', 'subjectAltName=DNS:api.fixture.test', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' })
const cert = readFileSync(join(dir, 'cert.pem'), 'utf8'), tlsKey = readFileSync(join(dir, 'key.pem'), 'utf8')
rmSync(dir, { recursive: true, force: true })

const suffix = randomUUID().slice(0, 8), modelId = 'gpt-fixture-' + suffix, groupId = 'gpt-' + suffix
let calls = 0, sawBadAuth = false, lastBody: Record<string, unknown> | null = null
// 第二把 Key：能列模型，对话由 onSecond 决定（模拟新线路好用或不好用）
const SECOND_KEY = 'sk-second-' + randomBytes(8).toString('hex')
let onSecond: () => Promise<number> = async () => 200, secondCalls = 0
const upstream = createServer({ key: tlsKey, cert }, async (req, res) => {
  res.setHeader('Content-Type', 'application/json')
  if (req.headers.host !== 'api.fixture.test') { res.statusCode = 421; res.end('{}'); return }
  const second = req.headers.authorization === 'Bearer ' + SECOND_KEY
  if (!second && req.headers.authorization !== 'Bearer ' + FIXTURE_KEY) { sawBadAuth = true; res.statusCode = 401; res.end(JSON.stringify({ error: { message: 'bad key' } })); return }
  if (req.method === 'GET' && req.url === '/v1/models') { res.end(JSON.stringify({ object: 'list', data: [{ id: modelId }, { id: 'text-embedding-3-small' }, { id: 'gpt-unpriced-' + suffix }] })); return }
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(Buffer.from(c))
  calls++
  lastBody = JSON.parse(Buffer.concat(chunks).toString())
  if (second) { secondCalls++; const status = await onSecond(); if (status !== 200) { res.statusCode = status; res.end(JSON.stringify({ error: { message: '余额不足' } })); return } }
  res.end(JSON.stringify({ id: 'chatcmpl-x', object: 'chat.completion', model: modelId + '-2025-01-31', choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 20 } } }))
})

async function main() {
  const { db } = await import('../lib/db')
  const { eq, inArray } = await import('drizzle-orm')
  const S = await import('../lib/db/schema')
  const { appSecrets } = await import('../lib/db/schema-secrets')
  const { upstreams } = await import('../lib/db/schema-upstreams')
  const { saveCnyDraft } = await import('../lib/pricing/cny-store')
  const E = await import('../lib/gateway/egress')
  const { testOpenAIConnection, quickConnectOpenAI, isChatModel } = await import('../lib/gateway/quick-connect')
  const { resolveRoute } = await import('../lib/gateway/route-store')
  const { suspendLiveRoute } = await import('../lib/gateway/live-check')
  const { reserveBoundMockBudget, claimMockDispatch } = await import('../lib/gateway/budget')
  const { dispatchUpstream } = await import('../lib/gateway/dispatch')
  const { recordCnyUsage } = await import('../lib/gateway/meter')
  const { strictUsage } = await import('../lib/gateway/strict-usage')
  const { appendLedger } = await import('../lib/credits')
  const { generateKey } = await import('../lib/keys')
  const { setSecret } = await import('../lib/secrets/store')
  const { upstreamModelMatches } = await import('../lib/gateway/route-types')

  // ── 纯策略 ──
  assert.equal(isChatModel('gpt-4o'), true); assert.equal(isChatModel('o3-mini'), true); assert.equal(isChatModel('text-embedding-3-small'), false); assert.equal(isChatModel('gpt-image-1'), false)
  assert.equal(upstreamModelMatches('gpt-4o', 'gpt-4o-2024-08-06'), true); assert.equal(upstreamModelMatches('gpt-4o', 'gpt-4o-mini'), false); assert.equal(upstreamModelMatches('claude-x', 'claude-x-20250929'), true)
  assert.throws(() => E.egressGrants('{'), /JSON/)
  assert.throws(() => E.egressGrants(JSON.stringify([{ provider: 'openai', origin: 'https://x.example.com', protocol: 'openai', authStyle: 'bearer' }])), /内置/)
  assert.throws(() => E.egressGrants(JSON.stringify([{ provider: 'evil', origin: 'https://10.0.0.1', protocol: 'openai', authStyle: 'bearer' }])), /HTTPS 域名/)
  assert.equal(E.egressGrants().length, 3)
  const base = { mode: 'real' as const, provider: 'fixture', origin: 'https://api.fixture.test', upstreamGroup: 'default', upstreamModel: modelId, channelId: 1, protocol: 'openai' as const, authStyle: 'bearer' as const, credentialRef: 'YUNMENG_ROUTE_KEY_FIXTURE', costs: { input: '1', output: '2', cacheRead: null, cacheWrite: null }, evidence: 'fixture costs' }
  assert.throws(() => E.authorizeEgress({ ...base, origin: 'https://evil.example.com' }), /授权/)
  assert.throws(() => E.authorizeEgress({ ...base, authStyle: 'raw' }), /授权/)
  assert.equal(E.authorizeEgress(base).provider, 'fixture')

  await new Promise<void>((r, j) => { upstream.once('error', j); upstream.listen(55443, '127.0.0.1', r) })
  // 私网/混合解析一律拒绝（仅开放 127.0.0.1 作为测试上游）
  E.setEgressTestHooks({ resolve: async () => ['127.0.0.1', '10.1.2.3'], port: 55443, ca: cert, allowLoopback: true })
  await assert.rejects(() => E.egressFetch(base, { method: 'GET', path: '/v1/models', signal: AbortSignal.timeout(5000), credential: FIXTURE_KEY }), /公网/)
  // 证书不受信任时拒绝连接
  E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55443, ca: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n', allowLoopback: true })
  await assert.rejects(() => E.egressFetch(base, { method: 'GET', path: '/v1/models', signal: AbortSignal.timeout(5000), credential: FIXTURE_KEY }))
  E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55443, ca: cert, allowLoopback: true })
  await assert.rejects(() => E.egressFetch(base, { method: 'GET', path: '/../admin', signal: AbortSignal.timeout(5000), credential: FIXTURE_KEY }), /路径/)
  await assert.rejects(() => E.egressFetch(base, { method: 'GET', path: '/v1/models', signal: AbortSignal.timeout(5000), credential: 'a\r\nX-Evil: 1' }), /凭据/)

  const [admin] = await db.insert(S.users).values({ email: 'live-' + suffix + '@test.local', role: 'admin' }).returning()
  const [model] = await db.insert(S.models).values({ modelId, upstreamId: modelId, displayName: modelId, productGroup: 'unassigned', listInput: 0, listOutput: 0, listCacheRead: 0, listCacheWrite: 0, upstreamCny: {} }).returning()
  const slot = 'ROUTE_KEY_FIXTURE_' + groupId.toUpperCase().replace(/-/g, '_')
  try {
    await saveCnyDraft({ modelRowId: model.id, expectedVersion: 0, prices: { input: '10', output: '40', cacheRead: '1', cacheWrite: null }, maxPromptTokens: 100000, changedBy: admin.id })
    // ① 测试连接：错 Key 被拒；正确 Key 列出对话模型并标出定价
    await assert.rejects(() => testOpenAIConnection({ origin: 'https://api.fixture.test', apiKey: 'sk-wrong-key-123' }), /拒绝/)
    await assert.rejects(() => testOpenAIConnection({ origin: 'https://evil.example.com', apiKey: FIXTURE_KEY }), /授权/)
    const t = await testOpenAIConnection({ origin: 'https://api.fixture.test', apiKey: FIXTURE_KEY })
    assert.deepEqual(t.candidates.map(c => c.upstreamModel), [modelId, 'gpt-unpriced-' + suffix])
    assert.equal(t.candidates[0].priced, true); assert.equal(t.candidates[1].priced, false)
    assert.equal(calls, 0)

    // ② 毛利不足拒绝；未导入模型拒绝；不会产生在线路由
    const common = { origin: 'https://api.fixture.test', groupId, groupName: 'GPT', evidence: 'fixture official price', actorId: admin.id, saveSecret: (s: string, v: string) => setSecret(s, v, admin.id) }
    const bad = await quickConnectOpenAI({ ...common, apiKey: FIXTURE_KEY, goLive: true, models: [{ upstreamModel: modelId, costs: { input: '9.9', output: '20', cacheRead: '0.5', cacheWrite: null } }, { upstreamModel: 'gpt-unpriced-' + suffix, costs: { input: '1', output: '1', cacheRead: null, cacheWrite: null } }] })
    assert.deepEqual(bad.results.map(r => r.ok), [false, false]); assert.match(bad.results[0].message, /毛利/); assert.match(bad.results[1].message, /导入/)
    assert.equal(bad.credentialRef, 'secret:' + slot)
    const [secretRow] = await db.select().from(appSecrets).where(eq(appSecrets.slot, slot))
    assert.ok(secretRow && !secretRow.ciphertext.includes(FIXTURE_KEY) && secretRow.last4 === FIXTURE_KEY.slice(-4))

    // ③ 正常接入：复用已加密的 Key，探测通过直接上线
    const ok = await quickConnectOpenAI({ ...common, apiKey: null, goLive: true, models: [{ upstreamModel: modelId, costs: { input: '5', output: '20', cacheRead: '0.5', cacheWrite: null } }] })
    assert.equal(ok.results[0].status, 'live', ok.results[0].message)
    assert.equal(calls, 1) // 毛利不足在保存路由时即拒绝，不会对上游发请求；只有本次探测 1 次
    const [liveModel] = await db.select().from(S.models).where(eq(S.models.id, model.id)); assert.equal(liveModel.status, 'active')
    const [group] = await db.select().from(S.productGroupSettings).where(eq(S.productGroupSettings.groupId, groupId)); assert.equal(group.status, 'live'); assert.equal(group.protocol, 'openai')
    const [binding] = await db.select().from(S.modelRoutes).where(eq(S.modelRoutes.modelRowId, model.id)); assert.equal(binding.status, 'live'); assert.equal(binding.config.credentialRef, 'secret:' + slot)
    assert.ok(!JSON.stringify(binding.config).includes(FIXTURE_KEY))

    // ④ 用户请求：开关关闭时只能解析不能派发；开启后真实派发并结算
    const generated = generateKey()
    const [key] = await db.insert(S.apiKeys).values({ userId: admin.id, name: 'live', keyHash: generated.hash, productGroup: groupId }).returning()
    await appendLedger({ userId: admin.id, deltaMicroCny: 10_000_000, type: 'adjustment' })
    const route = await resolveRoute({ userId: admin.id, keyId: key.id, modelId, protocol: 'openai' }); assert.equal(route.mode, 'real')
    const r1 = await reserveBoundMockBudget({ requestId: randomUUID(), userId: admin.id, keyId: key.id, modelId, protocol: 'openai', maxInput: 1000, maxOutput: 100 })
    await assert.rejects(() => claimMockDispatch(admin.id, r1.budget.requestId), /关闭/)
    process.env.YUNMENG_LIVE_GATEWAY = 'on'
    const r2 = await reserveBoundMockBudget({ requestId: randomUUID(), userId: admin.id, keyId: key.id, modelId, protocol: 'openai', maxInput: 1000, maxOutput: 100 })
    const claimed = await claimMockDispatch(admin.id, r2.budget.requestId)
    const before = calls
    const res = await dispatchUpstream(claimed.route!, { path: '/v1/chat/completions', payload: { model: modelId, messages: [{ role: 'user', content: 'hi' }], max_tokens: 100 }, stream: false, signal: AbortSignal.timeout(5000) })
    assert.equal(res.status, 200); assert.equal(calls, before + 1); assert.equal(lastBody?.model, modelId)
    const body = await res.json() as Record<string, unknown>
    assert.ok(upstreamModelMatches(modelId, body.model))
    const usage = strictUsage({ ...body, model: modelId }, modelId, 'openai')
    const charged = await recordCnyUsage({ requestId: r2.budget.requestId, userId: admin.id, keyId: key.id, requestedModel: modelId, snapshot: claimed.snapshot, requireBudget: true }, usage)
    // 100 入 ×10 + 20 缓存 ×1 + 10 出 ×40 = 1420 微元
    assert.equal(charged.revenueMicroCny, 1420); assert.equal(charged.costMicroCny, 710)

    // ④b 重新连接在售模型：先探测再切换；没通过时原线路、原 Key 都不动，客户一直能调用
    const { readCredential } = await import('../lib/gateway/credentials')
    const who = { userId: admin.id, keyId: key.id, modelId, protocol: 'openai' as const }, costs = { input: '4', output: '16', cacheRead: '0.4', cacheWrite: null }
    const bindingNow = async () => (await db.select().from(S.modelRoutes).where(eq(S.modelRoutes.modelRowId, model.id)))[0]
    const reconnect = async (over: Partial<Parameters<typeof quickConnectOpenAI>[0]> = {}) => (await quickConnectOpenAI({ ...common, apiKey: SECOND_KEY, goLive: true, models: [{ upstreamModel: modelId, costs }], ...over })).results[0]
    const b0 = await bindingNow(), historyOf = async () => (await db.select().from(S.modelRouteHistory).where(eq(S.modelRouteHistory.bindingId, b0.id))).length, h0 = await historyOf()
    const untouched = async () => { assert.deepEqual(await bindingNow(), b0); assert.equal(await historyOf(), h0); assert.equal(await readCredential('secret:' + slot), FIXTURE_KEY); assert.equal((await resolveRoute(who)).credentialRef, 'secret:' + slot) }
    let during = 0
    onSecond = async () => { await untouched(); during++; return 402 }
    const failed = await reconnect(); assert.equal(failed.ok, false); assert.match(failed.message, /402[\s\S]*原线路没有动/); assert.equal(during, 1); await untouched()
    const c0 = secondCalls
    assert.match((await reconnect({ models: [{ upstreamModel: modelId, costs: { ...costs, input: '9.9' } }] })).message, /毛利[\s\S]*原线路没有动/); assert.equal(secondCalls, c0); await untouched() // 毛利不足不发请求
    onSecond = async () => { await untouched(); during++; return 200 }
    const checked = await reconnect({ goLive: false }); assert.equal(checked.status, 'checked'); assert.match(checked.message, /没有切换/); await untouched()
    // 探测期间有人改了价：不切换
    onSecond = async () => { await db.update(S.models).set({ priceVersion: 9 }).where(eq(S.models.id, model.id)); return 200 }
    assert.match((await reconnect()).message, /已变化[\s\S]*原线路没有动/); await db.update(S.models).set({ priceVersion: 1 }).where(eq(S.models.id, model.id)); await untouched()
    // 切换时最后一步出错（探测证据不属于这次操作的人）：整体撤销
    const { runLiveCheck, replaceLiveRoute } = await import('../lib/gateway/live-check')
    const next = { ...b0.config, costs }, stray = await runLiveCheck({ modelRowId: model.id, productGroup: groupId, expectedVersion: 1, config: next, actorId: 'someone-else' })
    await assert.rejects(() => replaceLiveRoute({ modelRowId: model.id, productGroup: groupId, expectedRevision: b0.revision, expectedPriceVersion: 1, config: next, actorId: admin.id, checkId: stray.check.id }), /证据无效/); await untouched()
    // 通过：探测期间原线路仍可用，之后换到新 Key；原 Key 还在，没有被覆盖
    onSecond = async () => { await untouched(); during++; return 200 }
    const switched = await reconnect(); assert.equal(switched.status, 'live', switched.message); assert.match(switched.message, /已切换/); assert.equal(during, 3)
    const b9 = await bindingNow(); assert.equal(b9.status, 'live'); assert.equal(b9.config.credentialRef, 'secret:' + slot + '_2'); assert.equal((await resolveRoute(who)).credentialRef, 'secret:' + slot + '_2')
    assert.equal(await readCredential('secret:' + slot + '_2'), SECOND_KEY); assert.equal(await readCredential('secret:' + slot), FIXTURE_KEY)
    // 不填 Key 时沿用现在的；换回第一把 Key 时用回原位置
    onSecond = async () => 200
    assert.equal((await reconnect({ apiKey: null })).status, 'live'); assert.equal((await bindingNow()).config.credentialRef, 'secret:' + slot + '_2')
    assert.equal((await reconnect({ apiKey: FIXTURE_KEY })).status, 'live'); assert.equal((await bindingNow()).config.credentialRef, 'secret:' + slot)

    // ⑤ 后台保存分组资料：在售分组保持在售，客户调用不受影响；在售时不能改协议、不能删
    const { saveGroupSettings, deleteGroupSettings } = await import('../lib/pricing/group-store')
    const live = { userId: admin.id, keyId: key.id, modelId, protocol: 'openai' as const }
    const groupRow = async () => (await db.select().from(S.productGroupSettings).where(eq(S.productGroupSettings.groupId, key.productGroup)))[0]
    const g0 = await groupRow(); assert.equal(g0.status, 'live')
    const info = { groupId: g0.groupId, displayName: g0.displayName, blurb: '改一句介绍', protocol: 'openai' as const, upstreamId: g0.upstreamId, secretSlot: g0.secretSlot, sortOrder: 7 }
    assert.deepEqual(await saveGroupSettings(info), { created: false, status: 'live' })
    const g1 = await groupRow(); assert.equal(g1.status, 'live'); assert.equal(g1.blurb, '改一句介绍'); assert.equal(g1.sortOrder, 7)
    await resolveRoute(live)
    await assert.rejects(() => saveGroupSettings({ ...info, protocol: 'anthropic' }), /协议/)
    await assert.rejects(() => deleteGroupSettings(g0.groupId), /不能删/)
    await resolveRoute(live)
    // 新建的分组先是待验证，没有东西挂着时可以删
    const spare = { ...info, groupId: g0.groupId.slice(0, 20) + '-spare' }
    assert.deepEqual(await saveGroupSettings(spare), { created: true, status: 'pending' })
    assert.deepEqual(await saveGroupSettings(spare), { created: false, status: 'pending' })
    await deleteGroupSettings(spare.groupId)
    // 在售模型不能存价格草稿（会下架），原价和路由不变；下线后可以改价，旧路由仍不可用
    const draft = { modelRowId: model.id, expectedVersion: 1, prices: { input: '11', output: '40', cacheRead: '1', cacheWrite: null }, maxPromptTokens: 100000, changedBy: admin.id }
    await assert.rejects(() => saveCnyDraft(draft), /模型售价/)
    const [still] = await db.select().from(S.models).where(eq(S.models.id, model.id)); assert.equal(still.status, 'active'); assert.equal(still.priceVersion, 1)
    await resolveRoute(live)
    const [b1] = await db.select().from(S.modelRoutes).where(eq(S.modelRoutes.modelRowId, model.id))
    await suspendLiveRoute({ id: b1.id, actorId: admin.id })
    assert.equal(await saveCnyDraft(draft), 2)
    await assert.rejects(() => resolveRoute(live), /下线|价格|状态/)
    // ⑥ 重新接入后可下线
    const again = await quickConnectOpenAI({ ...common, apiKey: null, goLive: true, models: [{ upstreamModel: modelId, costs: { input: '5', output: '20', cacheRead: '0.5', cacheWrite: null } }] })
    assert.equal(again.results[0].status, 'live', again.results[0].message)
    const [b2] = await db.select().from(S.modelRoutes).where(eq(S.modelRoutes.modelRowId, model.id))
    await suspendLiveRoute({ id: b2.id, actorId: admin.id })
    await assert.rejects(() => resolveRoute({ userId: admin.id, keyId: key.id, modelId, protocol: 'openai' }), /下线|未审批|状态/)
    const [offModel] = await db.select().from(S.models).where(eq(S.models.id, model.id)); assert.equal(offModel.status, 'disabled')
    assert.equal(sawBadAuth, true) // 仅来自错误 Key 测试
    // ⑦ 生产部署模式禁止替换出口
    process.env.YUNMENG_DEPLOY_MODE = 'production'
    assert.throws(() => E.setEgressTestHooks(null), /生产/)
    delete process.env.YUNMENG_DEPLOY_MODE
    console.log('3A live egress (allowlist, private IP and TLS rejection), encrypted key, quick connect ChatGPT, live probe/approve, gated dispatch, settlement, reprice invalidation and suspend passed')
  } finally {
    await db.delete(S.requestBudgets).where(eq(S.requestBudgets.userId, admin.id))
    await db.delete(S.usageCharges).where(eq(S.usageCharges.userId, admin.id)); await db.delete(S.usageDaily).where(eq(S.usageDaily.userId, admin.id)); await db.delete(S.creditLedger).where(eq(S.creditLedger.userId, admin.id)); await db.delete(S.apiKeys).where(eq(S.apiKeys.userId, admin.id))
    const bindings = await db.select().from(S.modelRoutes).where(eq(S.modelRoutes.modelRowId, model.id))
    if (bindings.length) await db.delete(S.modelRouteHistory).where(inArray(S.modelRouteHistory.bindingId, bindings.map(b => b.id)))
    await db.delete(S.modelRoutes).where(eq(S.modelRoutes.modelRowId, model.id)); await db.delete(S.modelPublishChecks).where(eq(S.modelPublishChecks.modelRowId, model.id)); await db.delete(S.modelPriceHistory).where(eq(S.modelPriceHistory.modelRowId, model.id)); await db.delete(S.models).where(eq(S.models.id, model.id))
    await db.delete(S.productGroupSettings).where(eq(S.productGroupSettings.groupId, groupId)); await db.delete(appSecrets).where(inArray(appSecrets.slot, [slot, slot + '_2'])); await db.delete(upstreams).where(eq(upstreams.id, 'fixture')); await db.delete(S.users).where(eq(S.users.id, admin.id))
    E.setEgressTestHooks(null); upstream.close()
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
