/**
 * 3B 公开网关验收（零外网）：本机 HTTPS 假上游扮演 OpenAI 与 Anthropic。
 * 覆盖：匿名/错误密钥限流、Chat/Responses/Messages 三种接口的流式与非流式、工具调用与思考块透传、
 * 先结算后交付、上游拒绝释放预占、上游异常转对账、托管工具与服务端会话拒绝、客户端断开后继续结算、
 * 余额不足、真实开关、/v1/models 与余额查询、一键连接链接内容。
 * 运行：tsx --conditions=react-server ops/verify-gateway-live-db.ts
 */
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:https'

const OA_KEY = 'sk-oa-' + randomBytes(8).toString('hex'), AN_KEY = 'sk-an-' + randomBytes(8).toString('hex')
process.env.YUNMENG_ROUTE_KEY_OA = OA_KEY; process.env.YUNMENG_ROUTE_KEY_AN = AN_KEY
process.env.YUNMENG_EGRESS_ALLOWLIST = JSON.stringify([
  { provider: 'fixture-oa', origin: 'https://oa.fixture.test', protocol: 'openai', authStyle: 'bearer' },
  { provider: 'fixture-an', origin: 'https://an.fixture.test', protocol: 'anthropic', authStyle: 'x-api-key' },
])
process.env.YUNMENG_LIVE_GATEWAY = 'on'; process.env.YUNMENG_PUBLIC_GATEWAY = 'on'

const dir = mkdtempSync(join(tmpdir(), 'yunmeng-tls-'))
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=oa.fixture.test', '-addext', 'subjectAltName=DNS:oa.fixture.test,DNS:an.fixture.test', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' })
const cert = readFileSync(join(dir, 'cert.pem'), 'utf8'), tlsKey = readFileSync(join(dir, 'key.pem'), 'utf8')
rmSync(dir, { recursive: true, force: true })

const suffix = randomUUID().slice(0, 8)
const GPT = 'gpt-live-' + suffix, CLAUDE = 'claude-live-' + suffix
let mode = 'ok', posts = 0
const seen: Record<string, unknown>[] = []
const sse = (res: import('node:http').ServerResponse, frames: [string | null, unknown][], delay = 0) => {
  res.setHeader('Content-Type', 'text/event-stream')
  let i = 0
  const tick = () => {
    if (i >= frames.length) { res.end(); return }
    const [event, data] = frames[i++]
    res.write((event ? 'event: ' + event + '\n' : '') + 'data: ' + (typeof data === 'string' ? data : JSON.stringify(data)) + '\n\n')
    if (delay) setTimeout(tick, delay); else tick()
  }
  tick()
}
const upstream = createServer({ key: tlsKey, cert }, async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(Buffer.from(c))
  const host = req.headers.host
  const okAuth = host === 'oa.fixture.test' ? req.headers.authorization === 'Bearer ' + OA_KEY : req.headers['x-api-key'] === AN_KEY && req.headers['anthropic-version'] === '2023-06-01'
  res.setHeader('Content-Type', 'application/json')
  if (!okAuth) { res.statusCode = 401; res.end('{"error":{"message":"bad upstream key"}}'); return }
  if (req.method === 'GET') { res.end(JSON.stringify({ data: [{ id: GPT }, { id: CLAUDE }] })); return }
  posts++
  const b = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
  seen.push(b)
  if (mode === 'reject') { res.statusCode = 400; res.end(JSON.stringify({ error: { message: 'context too long for sk-abcdefghijklmnop' } })); return }
  if (mode === 'drop') { req.socket.destroy(); return }
  if (mode === 'crash') { res.statusCode = 500; res.end('{}'); return }
  const dated = String(b.model) + '-2025-01-01'
  if (req.url === '/v1/chat/completions') {
    const usage = { prompt_tokens: 300, completion_tokens: mode === 'huge' ? 90000 : 50, prompt_tokens_details: { cached_tokens: 100 } }
    if (!b.stream) { res.end(JSON.stringify({ id: 'c1', object: 'chat.completion', model: dated, choices: [{ index: 0, message: { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'ls', arguments: '{}' } }] }, finish_reason: 'tool_calls' }], ...(b.max_tokens === 1 ? {} : { usage }) })); return }
    const chunk = (choices: unknown[], u: unknown = null) => [null, { id: 'c1', object: 'chat.completion.chunk', model: dated, choices, usage: u }] as [null, unknown]
    const frames: [string | null, unknown][] = [chunk([{ index: 0, delta: { role: 'assistant', content: '' } }]), chunk([{ index: 0, delta: { tool_calls: [{ index: 0, id: 't1', type: 'function', function: { name: 'ls', arguments: '' } }] } }]), chunk([{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{}' } }] } }]), chunk([{ index: 0, delta: {}, finish_reason: 'tool_calls' }])]
    if (mode !== 'nousage') frames.push(chunk([], usage))
    frames.push([null, '[DONE]'])
    sse(res, frames, mode === 'slow' ? 40 : 0); return
  }
  if (req.url === '/v1/responses') {
    const usage = { input_tokens: 200, input_tokens_details: { cached_tokens: 50 }, output_tokens: 30, output_tokens_details: { reasoning_tokens: 10 }, total_tokens: 230 }
    const response = { id: 'resp_1', object: 'response', model: dated, status: 'completed', output: [{ type: 'function_call', name: 'shell', arguments: '{}', call_id: 'x' }], usage }
    if (!b.stream) { res.end(JSON.stringify(response)); return }
    sse(res, [['response.created', { type: 'response.created', response: { ...response, status: 'in_progress', usage: null, output: [] } }], ['response.output_item.added', { type: 'response.output_item.added', item: { type: 'function_call' } }], ['response.function_call_arguments.delta', { type: 'response.function_call_arguments.delta', delta: '{}' }], ['response.completed', { type: 'response.completed', response }]]); return
  }
  // Anthropic Messages
  const start = { type: 'message_start', message: { id: 'm1', type: 'message', role: 'assistant', model: dated.replace(/-2025-01-01$/, '-20250101'), content: [], usage: { input_tokens: 100, cache_read_input_tokens: 40, cache_creation_input_tokens: 20, output_tokens: 1 } } }
  if (!b.stream) { res.end(JSON.stringify({ id: 'm1', type: 'message', model: start.message.model, content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: 100, cache_read_input_tokens: 40, cache_creation_input_tokens: 20, output_tokens: 60 } })); return }
  sse(res, [['message_start', start], ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }], ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } }], ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } }], ['content_block_stop', { type: 'content_block_stop', index: 0 }], ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu', name: 'Bash', input: {} } }], ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"command":"ls"}' } }], ['content_block_stop', { type: 'content_block_stop', index: 1 }], ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 60 } }], ['message_stop', { type: 'message_stop' }]])
})

async function main() {
  const { db } = await import('../lib/db')
  const { eq, inArray, sql } = await import('drizzle-orm')
  const S = await import('../lib/db/schema')
  const { saveCnyDraft } = await import('../lib/pricing/cny-store')
  const E = await import('../lib/gateway/egress')
  const { saveRoute } = await import('../lib/gateway/route-store')
  const { runLiveCheck, approveLiveRoute } = await import('../lib/gateway/live-check')
  const { handleGateway } = await import('../lib/gateway/gateway')
  const { parseLive } = await import('../lib/gateway/live-request')
  const { appendLedger, getBalanceMicroCny } = await import('../lib/credits')
  const { generateKey } = await import('../lib/keys')
  const { listKeyModels, availableMicroCny } = await import('../lib/gateway/key-info')
  const { clientIp } = await import('../lib/gateway/client-ip')
  const { buildConnect, CC_SWITCH_USAGE_SCRIPT } = await import('../lib/connect/links')

  // ── 纯函数 ──
  const p = parseLive({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }, 'chat', 1000)
  assert.equal(p.maxOutput, 32000); assert.equal(p.payload.max_completion_tokens, 32000); assert.equal(p.inputBound, 1000 + 16 + 8192)
  assert.equal(p.reserveOutput, 32000)
  // 预扣下限：客户端 max_tokens 很小时预扣按 8192 计，但转发给上游的 max_tokens 不变
  const small = parseLive({ model: 'm', messages: [{ role: 'user', content: 'x' }], max_tokens: 16 }, 'chat', 10)
  assert.equal(small.maxOutput, 16); assert.equal(small.reserveOutput, 8192); assert.equal(small.payload.max_tokens, 16)
  assert.equal(parseLive({ model: 'm', messages: [{ role: 'user', content: 'x' }], max_tokens: 100000 }, 'messages', 10).reserveOutput, 100000)
  assert.equal(parseLive({ model: 'm', messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://x/y.png' } }] }], max_tokens: 10 }, 'chat', 100).inputBound, 100 + 16 + 3000 + 8192)
  assert.deepEqual(parseLive({ model: 'm', messages: [{ role: 'user', content: 'x' }], stream: true, max_tokens: 5 }, 'chat', 10).payload.stream_options, { include_usage: true })
  assert.throws(() => parseLive({ model: 'm', input: 'x', previous_response_id: 'r' }, 'responses', 10), /不支持的参数/)
  // 客户端新参数：未识别的丢弃不转发（Claude Code context_management、Codex client_metadata），output_config 放行
  const cc = parseLive({ model: 'm', messages: [{ role: 'user', content: 'x' }], max_tokens: 10, context_management: { edits: [] }, output_config: { effort: 'low' } }, 'messages', 10)
  assert.deepEqual(cc.dropped, ['context_management']); assert.equal('context_management' in cc.payload, false); assert.deepEqual(cc.payload.output_config, { effort: 'low' })
  assert.equal(parseLive({ model: 'm', messages: [{ role: 'user', content: 'x' }, { role: 'system', content: 'y' }], max_tokens: 10 }, 'messages', 10).payload.messages instanceof Array, true)
  const cx = parseLive({ model: 'm', input: 'x', client_metadata: { a: 1 } }, 'responses', 10)
  assert.deepEqual(cx.dropped, ['client_metadata']); assert.equal('client_metadata' in cx.payload, false)
  // 一键配置：生图模型不参与 Claude Code 档位映射；混入非原版名时主模型用 sonnet
  const mix = new URL(buildConnect({ origin: 'https://a.example', siteName: 'x', apiKey: 'k', protocol: 'anthropic', models: ['claude-fable-5', 'claude-opus-5', 'claude-opus-5-5', 'claude-sonnet-5-5', 'gpt-image-2-image2-1k'] }).links[0].url.replace('ccswitch://', 'https://ccswitch/')).searchParams
  assert.equal(mix.get('model'), null)
  const mix2 = new URL(buildConnect({ origin: 'https://a.example', siteName: 'x', apiKey: 'k', protocol: 'anthropic', models: ['云梦-fable', 'claude-fable-5', 'claude-opus-5', 'claude-opus-5-5', 'claude-sonnet-5-5'] }).links[0].url.replace('ccswitch://', 'https://ccswitch/')).searchParams
  assert.equal(mix2.get('model'), 'claude-sonnet-5-5'); assert.equal(mix2.get('haikuModel'), 'claude-sonnet-5-5'); assert.equal(mix2.get('opusModel'), 'claude-opus-5-5')
  // 一键导入后自动启用（enabled=true）
  for (const p of ['anthropic', 'openai'] as const) assert.equal(new URL(buildConnect({ origin: 'https://a.example', siteName: 'x', apiKey: 'k', protocol: p, models: [] }).links[0].url.replace('ccswitch://', 'https://ccswitch/')).searchParams.get('enabled'), 'true')
  // 下拉框选模型：写进 CC Switch 链接和配置文本；不在列表里的忽略
  const sel = (protocol: 'anthropic' | 'openai', models: string[], model?: string) => buildConnect({ origin: 'https://a.example', siteName: 'x', apiKey: 'k', protocol, models, model })
  const csel = sel('anthropic', ['claude-opus-5', 'claude-sonnet-5-5', 'gpt-image-2-image2-1k'], 'claude-sonnet-5-5')
  assert.equal(new URL(csel.links[0].url.replace('ccswitch://', 'https://ccswitch/')).searchParams.get('model'), 'claude-sonnet-5-5')
  assert.match(csel.snippets.find(x => x.id === 'claude-env')!.text, /ANTHROPIC_MODEL="claude-sonnet-5-5"/)
  assert.doesNotMatch(sel('anthropic', ['claude-opus-5'], 'gpt-image-2-image2-1k').snippets.find(x => x.id === 'claude-env')!.text, /ANTHROPIC_MODEL/)
  const osel = sel('openai', ['gpt-5.6-sol', 'gpt-6.2-sol', 'gpt-image-2.5-flare'], 'gpt-6.2-sol')
  assert.equal(new URL(osel.links[0].url.replace('ccswitch://', 'https://ccswitch/')).searchParams.get('model'), 'gpt-6.2-sol')
  assert.match(osel.snippets.find(x => x.id === 'codex-toml')!.text, /model = "gpt-6.2-sol"/)
  assert.match(osel.snippets.find(x => x.id === 'openai-sdk')!.text, /model="gpt-6.2-sol"/)
  assert.match(sel('openai', ['gpt-image-2.5-flare', 'gpt-5.6-sol']).snippets.find(x => x.id === 'codex-toml')!.text, /model = "gpt-5.6-sol"/)
  assert.throws(() => parseLive({ model: 'm', input: 'x', tools: [{ type: 'web_search' }] }, 'responses', 10), /托管工具/)
  assert.throws(() => parseLive({ model: 'm', messages: [{ role: 'user', content: 'x' }], max_tokens: 10, tools: [{ type: 'web_search_20250305', name: 'web_search' }] }, 'messages', 10), /托管工具/)
  assert.throws(() => parseLive({ model: 'm', messages: [{ role: 'user', content: 'x' }] }, 'messages', 10), /max_tokens/)
  assert.throws(() => parseLive({ model: 'm', messages: [{ role: 'user', content: 'x' }], n: 2 }, 'chat', 10), /n 只能/)
  assert.throws(() => parseLive({ model: 'm', messages: [{ role: 'user', content: 'x' }], service_tier: 'priority' }, 'chat', 10), /优先级/)
  const stripped = parseLive({ model: 'm', max_tokens: 9, messages: [{ role: 'user', content: [{ type: 'text', text: 'x', cache_control: { type: 'ephemeral' } }] }] }, 'messages', 10, { cacheWrite: false })
  assert.ok(!JSON.stringify(stripped.payload).includes('cache_control'))
  assert.equal(clientIp(new Headers({ 'x-forwarded-for': '6.6.6.6, 1.2.3.4' }), 1), '1.2.3.4'); assert.equal(clientIp(new Headers({ 'x-forwarded-for': '6.6.6.6' }), 0), 'direct')
  const oa = buildConnect({ origin: 'https://api.yunmeng.example', siteName: '云梦API', apiKey: 'sk-gr-abc', protocol: 'openai', models: ['gpt-4.1', 'gpt-5-codex'] })
  const codex = new URL(oa.links[0].url.replace('ccswitch://', 'https://ccswitch/')).searchParams
  assert.equal(codex.get('app'), 'codex'); assert.equal(codex.get('endpoint'), 'https://api.yunmeng.example/v1'); assert.equal(codex.get('apiKey'), 'sk-gr-abc'); assert.equal(codex.get('model'), 'gpt-5-codex'); assert.equal(codex.get('apiFormat'), 'openai_responses')
  assert.equal(Buffer.from(codex.get('usageScript')!, 'base64').toString(), CC_SWITCH_USAGE_SCRIPT)
  // 非 GPT 分组（如 Gemini）的 Codex 按钮带醒目提示；GPT 分组、空列表、只有生图模型时不带
  const warnOf = (models: string[]) => buildConnect({ origin: 'https://a.example', siteName: 'x', apiKey: 'k', protocol: 'openai', models }).links.find(l => l.id === 'ccswitch-codex')!.warning
  assert.match(warnOf(['gemini-4-carbon', 'gemini-4-neon', 'gpt-image-2-image2-1k']) ?? '', /暂不支持 Codex/)
  for (const m of [['gpt-6.2-sol', 'gemini-4-neon'], ['gpt-5-codex'], ['o3'], [], ['gpt-image-2-image2-1k']]) assert.equal(warnOf(m), undefined, JSON.stringify(m))
  assert.equal(oa.links.find(l => l.id === 'cherry')!.warning, undefined)
  const cherry = JSON.parse(Buffer.from(decodeURIComponent(oa.links[1].url.split('data=')[1]), 'base64').toString())
  assert.deepEqual(cherry, { id: 'yunmeng', name: '云梦API', baseUrl: 'https://api.yunmeng.example', apiKey: 'sk-gr-abc', type: 'openai' })
  const an = buildConnect({ origin: 'https://api.yunmeng.example/', siteName: '云梦API', apiKey: 'sk-gr-abc', protocol: 'anthropic', models: ['claude-sonnet-4-5', 'claude-opus-4-5'] })
  const cl = new URL(an.links[0].url.replace('ccswitch://', 'https://ccswitch/')).searchParams
  assert.equal(cl.get('app'), 'claude'); assert.equal(cl.get('endpoint'), 'https://api.yunmeng.example'); assert.equal(cl.get('model'), null)
  const cn = new URL(buildConnect({ origin: 'https://a.example', siteName: 'x', apiKey: 'k', protocol: 'anthropic', models: ['克劳德-旗舰', 'claude-haiku-x'] }).links[0].url.replace('ccswitch://', 'https://ccswitch/')).searchParams
  assert.equal(cn.get('model'), '克劳德-旗舰'); assert.equal(cn.get('haikuModel'), 'claude-haiku-x')
  assert.throws(() => buildConnect({ origin: 'http://evil.example', siteName: 'x', apiKey: 'k', protocol: 'openai', models: [] }), /HTTPS/)

  await new Promise<void>((r, j) => { upstream.once('error', j); upstream.listen(55444, '127.0.0.1', r) })
  E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55444, ca: cert, allowLoopback: true })
  const [admin] = await db.insert(S.users).values({ email: 'gw-' + suffix + '@test.local', role: 'admin' }).returning()
  const rows = await db.insert(S.models).values([GPT, CLAUDE].map(m => ({ modelId: m, upstreamId: m, displayName: m, productGroup: 'unassigned', listInput: 0, listOutput: 0, listCacheRead: 0, listCacheWrite: 0, upstreamCny: {}, contextWindow: 200000 }))).returning()
  const groups = ['gpt-' + suffix, 'claude-' + suffix]
  try {
    await saveCnyDraft({ modelRowId: rows[0].id, expectedVersion: 0, prices: { input: '10', output: '40', cacheRead: '1', cacheWrite: null }, maxPromptTokens: 128000, changedBy: admin.id })
    await saveCnyDraft({ modelRowId: rows[1].id, expectedVersion: 0, prices: { input: '20', output: '100', cacheRead: '2', cacheWrite: '25' }, maxPromptTokens: 200000, changedBy: admin.id })
    await db.insert(S.productGroupSettings).values([{ groupId: groups[0], ratio: 1, status: 'pending', protocol: 'openai' }, { groupId: groups[1], ratio: 1, status: 'pending', protocol: 'anthropic' }])
    const cfg = [
      { mode: 'real' as const, provider: 'fixture-oa', origin: 'https://oa.fixture.test', upstreamGroup: 'default', upstreamModel: GPT, channelId: 1, protocol: 'openai' as const, authStyle: 'bearer' as const, credentialRef: 'YUNMENG_ROUTE_KEY_OA', costs: { input: '5', output: '20', cacheRead: '0.5', cacheWrite: null }, evidence: 'fixture costs' },
      { mode: 'real' as const, provider: 'fixture-an', origin: 'https://an.fixture.test', upstreamGroup: 'default', upstreamModel: CLAUDE, channelId: 1, protocol: 'anthropic' as const, authStyle: 'x-api-key' as const, credentialRef: 'YUNMENG_ROUTE_KEY_AN', costs: { input: '10', output: '50', cacheRead: '1', cacheWrite: '12' }, evidence: 'fixture costs' },
    ]
    const keys: { plaintext: string; id: string }[] = []
    for (const i of [0, 1]) {
      const binding = await saveRoute({ modelRowId: rows[i].id, productGroup: groups[i], expectedRevision: 0, expectedPriceVersion: 1, config: cfg[i], actorId: admin.id })
      const { check } = await runLiveCheck({ modelRowId: rows[i].id, productGroup: groups[i], expectedVersion: 1, config: cfg[i], actorId: admin.id })
      await approveLiveRoute({ id: binding.id, revision: binding.revision, checkId: check.id, actorId: admin.id })
      const g = generateKey(); const [k] = await db.insert(S.apiKeys).values({ userId: admin.id, name: 'k' + i, keyHash: g.hash, productGroup: groups[i] }).returning(); keys.push({ plaintext: g.plaintext, id: k.id })
    }
    posts = 0
    const call = (kind: 'chat' | 'messages' | 'responses', body: unknown, key = keys[kind === 'messages' ? 1 : 0].plaintext, ip = '9.9.9.9') => handleGateway(new Request('http://gw.local/v1/x', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip, ...(kind === 'messages' ? { 'x-api-key': key, 'anthropic-beta': 'context-1m-2025-08-07,interleaved-thinking-2025-05-14' } : { Authorization: 'Bearer ' + key }) }, body: JSON.stringify(body) }), kind)
    process.env.YUNMENG_TRUSTED_PROXIES = '1'
    const budgetOf = async (res: Response) => (await db.select().from(S.requestBudgets).where(eq(S.requestBudgets.requestId, res.headers.get('x-request-id')!)))[0]
    const chat = { model: GPT, messages: [{ role: 'user', content: 'list files' }], tools: [{ type: 'function', function: { name: 'ls', parameters: { type: 'object' } } }], max_tokens: 1000 }

    // 鉴权与限流
    assert.equal((await call('chat', chat, 'sk-gr-wrong', '7.7.7.7')).status, 401)
    for (let i = 0; i < 30; i++) await call('chat', chat, 'sk-gr-wrong' + i, '8.8.8.8')
    assert.equal((await call('chat', chat, 'sk-gr-wrong', '8.8.8.8')).status, 429)
    assert.equal((await call('chat', chat, keys[0].plaintext, '8.8.8.8')).status !== 429, true) // 有效 Key 不受错误计数影响
    // 余额不足
    const poor = await call('chat', chat); assert.equal(poor.status, 402)
    // 余额 > 0 即放行（不要求覆盖最大费用），按实际用量结算，可小幅透支；透支后再请求 402
    await appendLedger({ userId: admin.id, deltaMicroCny: 1, type: 'adjustment' })
    const thin = await call('chat', chat); assert.equal(thin.status, 200, 'small positive balance should pass'); await thin.text()
    const [afterThin] = await db.select({ t: sql<string>`coalesce(sum(${S.creditLedger.deltaMicroCny}),0)` }).from(S.creditLedger).where(eq(S.creditLedger.userId, admin.id))
    assert.equal(BigInt(afterThin.t) < BigInt(1), true)
    if (BigInt(afterThin.t) <= BigInt(0)) assert.equal((await call('chat', chat)).status, 402)
    await appendLedger({ userId: admin.id, deltaMicroCny: 1 - Number(afterThin.t), type: 'adjustment' })
    await appendLedger({ userId: admin.id, deltaMicroCny: -1, type: 'adjustment' })
    await appendLedger({ userId: admin.id, deltaMicroCny: 50_000_000, type: 'adjustment' })
    // 不支持的模型 / 托管工具 / 会话引用：不发上游
    const before = posts
    assert.equal((await call('chat', { ...chat, model: 'nope' })).status, 404)
    assert.equal((await call('responses', { model: GPT, input: 'x', tools: [{ type: 'web_search' }] })).status, 400)
    assert.equal((await call('responses', { model: GPT, input: 'x', previous_response_id: 'resp_0' })).status, 400)
    assert.equal(posts, before)

    // ① Chat 非流式 + 工具调用：(200 入×10 + 100 缓存×1 + 50 出×40) = 4100 微元
    let res = await call('chat', chat)
    assert.equal(res.status, 200); const j = await res.json() as { model: string; choices: { message: { tool_calls: unknown[] } }[] }
    assert.equal(j.model, GPT); assert.equal(j.choices[0].message.tool_calls.length, 1)
    let b = await budgetOf(res); assert.equal(b.status, 'settled'); assert.equal(b.actualMicroCny, 4100)
    assert.ok(b.maxInput < 128000) // 由请求字节推导的输入上界，而非整个上下文
    assert.equal((seen.at(-1)!.model), GPT)
    // ①b 上游无视很小的 max_tokens（思考型模型）：返回 50 出 > 16，但预扣下限覆盖，照常结算不转对账
    for (const stream of [false, true]) {
      res = await call('chat', { ...chat, max_tokens: 16, stream })
      assert.equal(res.status, 200); await res.text()
      b = await budgetOf(res); assert.equal(b.status, 'settled', 'stream=' + stream); assert.equal(b.actualMicroCny, 4100); assert.equal(b.maxOutput, 8192)
      assert.equal(seen.at(-1)!.max_tokens, 16)
    }

    // ② Chat 流式：工具调用增量原样转发，[DONE] 在结算后发出
    res = await call('chat', { ...chat, stream: true })
    let text = await res.text()
    assert.match(text, /tool_calls/); assert.ok(text.trimEnd().endsWith('data: [DONE]')); assert.ok(!text.includes(GPT + '-2025'))
    b = await budgetOf(res); assert.equal(b.status, 'settled'); assert.equal(b.actualMicroCny, 4100)
    assert.deepEqual(seen.at(-1)!.stream_options, { include_usage: true })

    // ③ Responses 非流式与流式（Codex）：(150×10 + 50×1 + 30×40) = 2750
    res = await call('responses', { model: GPT, input: [{ role: 'user', content: 'hi' }], stream: false, store: false, tools: [{ type: 'function', name: 'shell', parameters: {} }], reasoning: { effort: 'low' } })
    assert.equal(res.status, 200); assert.equal((await res.json() as { model: string }).model, GPT); b = await budgetOf(res); assert.equal(b.actualMicroCny, 2750)
    assert.equal(seen.at(-1)!.max_output_tokens, 32000)
    res = await call('responses', { model: GPT, input: 'hi', stream: true, max_output_tokens: 500 })
    text = await res.text()
    assert.match(text, /event: response.function_call_arguments.delta/); assert.match(text, /event: response.completed/); assert.ok(text.indexOf('response.completed') > text.indexOf('arguments.delta'))
    b = await budgetOf(res); assert.equal(b.status, 'settled'); assert.equal(b.actualMicroCny, 2750)

    // ④ Messages 流式：思考块、工具块透传，缓存读写计费；beta 头过滤 1M 上下文
    res = await call('messages', { model: CLAUDE, max_tokens: 4096, stream: true, thinking: { type: 'enabled', budget_tokens: 1024 }, messages: [{ role: 'user', content: 'hi' }], tools: [{ name: 'Bash', input_schema: { type: 'object' } }] })
    text = await res.text()
    assert.match(text, /thinking_delta/); assert.match(text, /input_json_delta/); assert.match(text, /event: message_stop/)
    b = await budgetOf(res); assert.equal(b.status, 'settled')
    // 100×20 + 40×2 + 20×25 + 60×100 = 8580
    assert.equal(b.actualMicroCny, 8580)
    res = await call('messages', { model: CLAUDE, max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] })
    assert.equal(res.status, 200); assert.equal((await res.json() as { model: string }).model, CLAUDE)

    // ⑤ 上游拒绝：原因转给客户端（密钥打码），预占释放，不扣费
    const bal = await getBalanceMicroCny(admin.id)
    mode = 'reject'; res = await call('chat', chat); assert.equal(res.status, 400); const rej = await res.text(); assert.match(rej, /context too long/); assert.ok(!rej.includes('abcdefghijklmnop'))
    b = await budgetOf(res); assert.equal(b.status, 'released'); assert.equal(b.reason, 'upstream_http_400')
    // ⑥ 上游 500：转人工对账
    mode = 'crash'; res = await call('chat', chat); assert.equal(res.status, 503); b = await budgetOf(res); assert.equal(b.status, 'review'); assert.equal(b.reason, 'unknown: 上游返回 HTTP 500')
    const crashId = b.requestId
    // ⑥b 有余额但被待核对请求冻结：可用为负，余额接口返回 0，调用 402 并说明冻结（不提示充值）
    const crashReserved = b.reservedMicroCny
    await db.update(S.requestBudgets).set({ reservedMicroCny: 999_000_000 }).where(eq(S.requestBudgets.requestId, crashId))
    const usage = await (await import('../app/v1/usage/route')).GET(new Request('http://127.0.0.1/v1/usage', { headers: { Authorization: 'Bearer ' + keys[0].plaintext } }))
    const u = await usage.json() as { remaining: number; balance: number; held: number }; assert.equal(u.remaining, 0); assert.ok(u.balance > 0); assert.ok(u.held >= 999)
    res = await call('chat', chat); assert.equal(res.status, 402); const frozenText = await res.text(); assert.match(frozenText, /¥999\.00 因请求进行中或待核对被冻结/); assert.ok(!frozenText.includes('请充值'))
    await db.update(S.requestBudgets).set({ reservedMicroCny: crashReserved }).where(eq(S.requestBudgets.requestId, crashId))
    // ⑥c 连接阶段就失败：确定没发到上游，当场释放
    E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55499, ca: cert, allowLoopback: true })
    res = await call('chat', chat); assert.equal(res.status, 503); assert.match(await res.text(), /未发送、不扣费/); b = await budgetOf(res); assert.equal(b.status, 'released'); assert.match(b.reason ?? '', /^not_sent: /)
    E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55444, ca: 'invalid', allowLoopback: true })
    res = await call('chat', chat); b = await budgetOf(res); assert.equal(b.status, 'released', 'TLS 未完成'); 
    E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55444, ca: cert, allowLoopback: true })
    // ⑥d 请求已送达但上游断开：不能确定，转待核对
    mode = 'drop'; res = await call('chat', chat); b = await budgetOf(res); assert.equal(b.status, 'review'); assert.match(b.reason ?? '', /^unknown: 上游请求失败/)
    const dropId = b.requestId
    // ⑥e 自动退回：旧记录、已有用量、未到时间的不动；开关关闭不动；超过每日上限不动
    const { releaseExpiredHolds, listAutoReleased } = await import('../lib/gateway/auto-release')
    const set = (v: Partial<typeof S.requestBudgets.$inferInsert>) => db.update(S.requestBudgets).set(v).where(eq(S.requestBudgets.requestId, dropId))
    const state = async () => (await db.select().from(S.requestBudgets).where(eq(S.requestBudgets.requestId, dropId)))[0]
    const old = new Date(Date.now() - 180000), dropReason = b.reason
    assert.equal(await releaseExpiredHolds(admin.id), 0)
    for (const reason of ['unknown', 'metered: 实际用量超过预占']) { await set({ updatedAt: old, reason }); assert.equal(await releaseExpiredHolds(admin.id), 0, reason) }
    await set({ reason: dropReason, updatedAt: old })
    process.env.YUNMENG_AUTO_RELEASE = 'off'; assert.equal(await releaseExpiredHolds(admin.id), 0); delete process.env.YUNMENG_AUTO_RELEASE
    const beforeRelease = await getBalanceMicroCny(admin.id)
    assert.deepEqual((await Promise.all([1, 2, 3].map(() => releaseExpiredHolds(admin.id)))).sort(), [0, 0, 1]) // 并发只退一次
    b = await state(); assert.equal(b.status, 'released'); assert.match(b.reason ?? '', /^auto_released: 上游请求失败/); assert.equal(await getBalanceMicroCny(admin.id), beforeRelease)
    assert.ok((await listAutoReleased()).some(r => r.requestId === dropId))
    process.env.YUNMENG_AUTO_RELEASE_DAILY = '1'
    mode = 'drop'; res = await call('chat', chat); const second = (await budgetOf(res)).requestId
    await db.update(S.requestBudgets).set({ updatedAt: old }).where(eq(S.requestBudgets.requestId, second))
    assert.equal(await releaseExpiredHolds(admin.id), 0, '达到每日上限'); delete process.env.YUNMENG_AUTO_RELEASE_DAILY
    const heldNow = (await db.select().from(S.requestBudgets).where(eq(S.requestBudgets.requestId, second)))[0].reservedMicroCny
    assert.ok(heldNow > 0); await availableMicroCny(admin.id) // 查余额即触发退回
    assert.equal((await db.select().from(S.requestBudgets).where(eq(S.requestBudgets.requestId, second)))[0].status, 'released')
    // 服务重启留下的在途请求：30 分钟内不动，35 分钟后退回
    await set({ status: 'pending', reason: null, updatedAt: new Date(Date.now() - 30 * 60000) }); assert.equal(await releaseExpiredHolds(admin.id), 0)
    await set({ updatedAt: new Date(Date.now() - 36 * 60000) }); assert.equal(await releaseExpiredHolds(admin.id), 1); assert.match((await state()).reason ?? '', /请求中断/)
    // ⑥f 有可信用量但超过预占：记为 metered，留给管理员按实际用量结算
    for (const stream of [false, true]) { mode = 'huge'; res = await call('chat', { ...chat, stream }); await res.text(); b = await budgetOf(res); assert.equal(b.status, 'review'); assert.match(b.reason ?? '', /^metered: /); await db.delete(S.requestBudgets).where(eq(S.requestBudgets.requestId, b.requestId)) }
    // ⑦ 流式缺用量：发错误帧、不发 [DONE]、转对账
    mode = 'nousage'; res = await call('chat', { ...chat, stream: true }); text = await res.text(); assert.ok(!text.includes('[DONE]')); assert.match(text, /待核对/); b = await budgetOf(res); assert.equal(b.status, 'review')
    assert.match(b.reason ?? '', /^unknown: ./)
    const noUsageId = b.requestId
    // ⑧ 客户端中途断开：继续读完上游并结算
    mode = 'slow'; res = await call('chat', { ...chat, stream: true })
    const reader = res.body!.getReader(); await reader.read(); await reader.cancel()
    for (let i = 0; i < 50; i++) { b = await budgetOf(res); if (b.status !== 'pending') break; await new Promise(r => setTimeout(r, 50)) }
    assert.equal(b.status, 'settled'); assert.equal(b.actualMicroCny, 4100)
    mode = 'ok'
    assert.equal(await getBalanceMicroCny(admin.id), bal - 4100)

    // ⑨ 余额查询与模型列表
    const money = await availableMicroCny(admin.id); assert.equal(money.held, (await db.select().from(S.requestBudgets).where(eq(S.requestBudgets.userId, admin.id))).filter(x => x.status === 'review').reduce((n, x) => n + x.reservedMicroCny, 0))
    assert.deepEqual((await listKeyModels(groups[0])).map(m => m.id), [GPT])
    // ⑪ 真实线路人工对账：后台列出、等待期内拒绝、释放零用量、按核实用量结算（可超预占），均写审计
    const { listReviewQueue, reconcileRequest } = await import('../lib/gateway/reconcile')
    const queued = (await listReviewQueue()).filter(r => r.requestId === crashId || r.requestId === noUsageId)
    assert.equal(queued.length, 2); assert.ok(queued.every(r => r.mode === 'real' && r.status === 'review'))
    const proof = { actorId: admin.id, evidence: 'fixture-upstream-log-1' }
    await assert.rejects(() => reconcileRequest(crashId, proof, { kind: 'release' }), /两分钟/)
    process.env.YUNMENG_AUTO_RELEASE = 'off' // 以下验证人工对账，避免查余额时被自动退回
    await db.update(S.requestBudgets).set({ updatedAt: new Date(Date.now() - 180000) }).where(inArray(S.requestBudgets.requestId, [crashId, noUsageId]))
    const heldBefore = (await availableMicroCny(admin.id)).held, balBefore = await getBalanceMicroCny(admin.id)
    const crashRow = (await db.select().from(S.requestBudgets).where(eq(S.requestBudgets.requestId, crashId)))[0]
    await reconcileRequest(crashId, proof, { kind: 'release' })
    await assert.rejects(() => reconcileRequest(crashId, proof, { kind: 'release' }), /两分钟|已结算|待对账/)
    b = (await db.select().from(S.requestBudgets).where(eq(S.requestBudgets.requestId, crashId)))[0]; assert.equal(b.status, 'released'); assert.equal(b.actualMicroCny, 0)
    assert.equal((await availableMicroCny(admin.id)).held, heldBefore - crashRow.reservedMicroCny); assert.equal(await getBalanceMicroCny(admin.id), balBefore)
    // 输出 9000 超过预占上界 8192：真实线路凭证裁决仍按实际用量结算（200×10 + 100×1 + 9000×40 = 362100 微元）
    await reconcileRequest(noUsageId, proof, { kind: 'settle', usage: { input: 200, output: 9000, cacheRead: 100, cacheWrite: 0 } })
    b = (await db.select().from(S.requestBudgets).where(eq(S.requestBudgets.requestId, noUsageId)))[0]; assert.equal(b.status, 'settled'); assert.equal(b.actualMicroCny, 362100)
    assert.equal(await getBalanceMicroCny(admin.id), balBefore - 362100)
    const audits = await db.select().from(S.budgetReviews).where(inArray(S.budgetReviews.requestId, [crashId, noUsageId]))
    assert.deepEqual(audits.map(x => x.decision).sort(), ['release', 'settle'])
    await assert.rejects(() => reconcileRequest(noUsageId, proof, { kind: 'settle', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } }))
    // ⑩ 真实开关关闭：解析到真实路由也拒绝
    process.env.YUNMENG_LIVE_GATEWAY = 'off'; res = await call('chat', chat); assert.equal(res.status, 503); process.env.YUNMENG_LIVE_GATEWAY = 'on'
    console.log('3B public gateway: auth/IP limits, chat/responses/messages stream+nonstream with tools and thinking, settle-before-deliver, upstream reject release, failure review, hosted tool rejection, disconnect drain settlement, usage/models and connect links passed')
  } finally {
    process.env.YUNMENG_TRUSTED_PROXIES = ''
    await db.delete(S.requestBudgets).where(eq(S.requestBudgets.userId, admin.id))
    await db.delete(S.usageCharges).where(eq(S.usageCharges.userId, admin.id)); await db.delete(S.usageDaily).where(eq(S.usageDaily.userId, admin.id)); await db.delete(S.creditLedger).where(eq(S.creditLedger.userId, admin.id)); await db.delete(S.apiKeys).where(eq(S.apiKeys.userId, admin.id))
    const ids = rows.map(r => r.id)
    const bindings = await db.select().from(S.modelRoutes).where(inArray(S.modelRoutes.modelRowId, ids))
    if (bindings.length) await db.delete(S.modelRouteHistory).where(inArray(S.modelRouteHistory.bindingId, bindings.map(x => x.id)))
    await db.delete(S.modelRoutes).where(inArray(S.modelRoutes.modelRowId, ids)); await db.delete(S.modelPublishChecks).where(inArray(S.modelPublishChecks.modelRowId, ids)); await db.delete(S.modelPriceHistory).where(inArray(S.modelPriceHistory.modelRowId, ids)); await db.delete(S.models).where(inArray(S.models.id, ids))
    await db.delete(S.productGroupSettings).where(inArray(S.productGroupSettings.groupId, groups)); await db.delete(S.users).where(eq(S.users.id, admin.id))
    E.setEgressTestHooks(null); upstream.close()
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
