/**
 * 生图、生视频 MCP 工具验收（零外网）：本机 HTTPS 假上游 + 真实账本。
 * 覆盖：协议握手、先报价后扣费、金额不符不提交、重复与并发请求只扣一次、慢任务查询、失败退款后可重试、
 *      待核对不重复提交、他人查不到任务、视频签名链接免密钥下载、链接被改动或过期即失效。
 * 运行：tsx --conditions=react-server ops/verify-mcp-db.ts
 */
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:https'

const UP_KEY = 'sk-up-' + randomBytes(8).toString('hex'), ORIGIN = 'https://media.fixture.test'
process.env.YUNMENG_ROUTE_KEY_MEDIA = UP_KEY
process.env.YUNMENG_EGRESS_ALLOWLIST = JSON.stringify([{ provider: 'fixture-media', origin: ORIGIN, protocol: 'openai', authStyle: 'bearer' }])
process.env.YUNMENG_LIVE_GATEWAY = 'on'; process.env.YUNMENG_PUBLIC_GATEWAY = 'on'
process.env.APP_URL = process.env.YUNMENG_API_ORIGIN = 'https://api.fixture.test'
process.env.YUNMENG_MCP_WAIT_MS = '5000'

const dir = mkdtempSync(join(tmpdir(), 'yunmeng-tls-'))
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=media.fixture.test', '-addext', 'subjectAltName=DNS:media.fixture.test', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' })
const cert = readFileSync(join(dir, 'cert.pem'), 'utf8'), tlsKey = readFileSync(join(dir, 'key.pem'), 'utf8')
rmSync(dir, { recursive: true, force: true })

const suffix = randomUUID().slice(0, 8), IMG = 'mcp-img-' + suffix, VID = 'mcp-video-' + suffix
let mode = 'ok', delay = 0, imagePosts = 0, videoPosts = 0, videoState = 'running'
const upstream = createServer({ key: tlsKey, cert }, async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(Buffer.from(c))
  res.setHeader('Content-Type', 'application/json')
  if (req.headers.authorization !== 'Bearer ' + UP_KEY) { res.statusCode = 401; res.end('{}'); return }
  if (req.method === 'POST') {
    const isVideo = req.url === '/v1/videos'
    if (isVideo) videoPosts++; else imagePosts++
    const n = Number((JSON.parse(Buffer.concat(chunks).toString()) as { n?: number }).n ?? 1)
    const now = mode
    if (delay) await new Promise(r => setTimeout(r, delay))
    if (now === 'reject') { res.statusCode = 400; res.end('{"error":{"message":"内容未通过审核"}}'); return }
    if (now === 'crash') { res.statusCode = 500; res.end('{}'); return }
    res.end(JSON.stringify(isVideo ? { id: 'task_' + videoPosts, status: 'queued' } : { created: 1, data: Array.from({ length: n }, (_, i) => ({ url: ORIGIN + '/img/' + i + '.png' })) })); return
  }
  if (req.url?.startsWith('/media/')) { res.setHeader('Content-Type', 'video/mp4'); res.end('MP4DATA'); return }
  res.end(JSON.stringify({ id: req.url!.split('/').pop(), status: videoState, ...(videoState === 'succeeded' ? { content: { video_url: ORIGIN + '/media/a.mp4' }, usage: { billing_seconds: 4 } } : {}) }))
})

async function main() {
  await new Promise<void>(r => upstream.listen(55446, '127.0.0.1', r))
  const { db } = await import('../lib/db')
  const { eq, inArray } = await import('drizzle-orm')
  const S = await import('../lib/db/schema')
  const E = await import('../lib/gateway/egress')
  const U = await import('../lib/billing/unit')
  const route = await import('../app/mcp/route')
  const file = await import('../app/v1/videos/file/[token]/route')
  const L = await import('../lib/mcp/video-link')
  const { appendLedger, getBalanceMicroCny } = await import('../lib/credits')
  const { generateKey } = await import('../lib/keys')
  E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55446, ca: cert, allowLoopback: true })

  const people = await db.insert(S.users).values([{ email: 'mcp-' + suffix + '@test.local', role: 'admin' }, { email: 'mcp2-' + suffix + '@test.local' }]).returning()
  const admin = people.find(p => p.role === 'admin')!, other = people.find(p => p !== admin)!
  const g = generateKey(), g2 = generateKey()
  await db.insert(S.apiKeys).values([{ userId: admin.id, name: 'mcp', keyHash: g.hash, productGroup: 'unassigned' }, { userId: other.id, name: 'mcp', keyHash: g2.hash, productGroup: 'unassigned' }])
  const ids: string[] = []
  try {
    const rows = await db.insert(S.unitModels).values([
      { modelId: IMG, kind: 'image', unit: 'image', prices: { 标准: '0.06' }, actorId: admin.id },
      { modelId: VID, kind: 'video', unit: 'second', prices: { '480p': '0.1624', '720p': '0.3472' }, actorId: admin.id },
    ]).returning()
    ids.push(...rows.map(r => r.id))
    const cfg = { provider: 'fixture-media', origin: ORIGIN, credentialRef: 'YUNMENG_ROUTE_KEY_MEDIA', authStyle: 'bearer' as const }
    for (const r of rows) {
      const c = await U.configureUnitModel({ id: r.id, version: 1, costs: r.kind === 'image' ? { 标准: '0.01' } : { '480p': '0.05', '720p': '0.1' }, upstream: { ...cfg, upstreamModel: 'up', ...(r.kind === 'video' ? { apiFormat: 'seedance' as const, minSeconds: 4, maxSeconds: 15 } : {}) }, actorId: admin.id })
      await U.setUnitStatus({ id: r.id, version: c.version, live: true, actorId: admin.id })
    }

    const post = (body: unknown, key: string | null = g.plaintext) => route.POST(new Request('http://localhost/mcp', { method: 'POST', headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'X-Forwarded-For': '203.0.113.9' }, body: JSON.stringify(body) }))
    const rpc = async (method: string, params: unknown = {}, key?: string) => (await (await post({ jsonrpc: '2.0', id: 1, method, params }, key)).json()) as { result?: Record<string, unknown>; error?: { code: number } }
    const tool = async (name: string, args: unknown, key?: string) => {
      const r = (await rpc('tools/call', { name, arguments: args }, key)).result as { content: { text: string }[]; isError?: boolean }
      return { text: r.content[0].text, error: r.isError === true }
    }
    const taskId = (t: string) => /任务号：(\w+)/.exec(t)![1]

    // ── 协议 ──
    assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'initialize' }, null)).status, 401)
    assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).result!.protocolVersion, '2025-06-18')
    assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202)
    assert.equal((await rpc('nope')).error!.code, -32601); assert.equal((await rpc('tools/call', { name: 'nope' })).error!.code, -32602)
    assert.equal((await post([1])).status, 400); assert.equal(route.GET().status, 405)
    const list = (await rpc('tools/list')).result!.tools as { name: string; annotations: { readOnlyHint: boolean } }[]
    assert.deepEqual(list.filter(t => !t.annotations.readOnlyHint).map(t => t.name), ['generate_image', 'generate_video'])
    const models = await tool('list_models', {})
    assert.match(models.text, new RegExp(IMG + '：¥0.06/张')); assert.match(models.text, new RegExp(VID + '：480p ¥0.1624/秒，720p ¥0.3472/秒（4–15 秒）')); assert.ok(!models.text.includes('0.05'))

    // ── 报价不扣费；余额不足；金额不符不提交 ──
    const img = { model: IMG, prompt: '一只猫' }
    let r = await tool('quote_image', img); assert.match(r.text, /报价.*¥0\.06/); assert.equal(imagePosts, 0)
    r = await tool('generate_image', { ...img, confirmed_cost: '0.06' }); assert.ok(r.error); assert.match(r.text, /余额不足/); assert.equal(imagePosts, 0)
    await appendLedger({ userId: admin.id, deltaMicroCny: 10_000_000, type: 'adjustment', refType: 'test', refId: suffix })
    r = await tool('generate_image', { ...img, confirmed_cost: '0.05' }); assert.ok(r.error); assert.match(r.text, /费用对不上/)
    assert.match((await tool('generate_image', { ...img, n: 2, confirmed_cost: '0.06' })).text, /费用对不上/) // 改了张数，旧报价作废
    assert.ok((await tool('generate_image', { ...img, evil: 1 })).error); assert.ok((await tool('generate_image', { model: IMG, prompt: '' })).error)
    assert.equal(imagePosts, 0); assert.equal(await getBalanceMicroCny(admin.id), 10_000_000)

    // ── 图片：成功、重复与并发只扣一次、明确要新的一份才再扣 ──
    const burst = await Promise.all(Array.from({ length: 5 }, () => tool('generate_image', { ...img, confirmed_cost: '0.06' })))
    assert.ok(burst.every(x => !x.error && x.text === burst[0].text)); assert.match(burst[0].text, /https:\/\/api\.fixture\.test\/v1\/images\/file\//)
    assert.equal(imagePosts, 1); assert.equal(await getBalanceMicroCny(admin.id), 9_940_000)
    await tool('generate_image', { ...img, confirmed_cost: '0.06' }); assert.equal(imagePosts, 1)
    await tool('generate_image', { ...img, confirmed_cost: 0.06, new_copy: true }); assert.equal(imagePosts, 2)

    // ── 慢任务：先给任务号，再查到结果；别人查不到 ──
    delay = 900; process.env.YUNMENG_MCP_WAIT_MS = '300'
    r = await tool('generate_image', { ...img, prompt: '慢', confirmed_cost: '0.06' }); assert.match(r.text, /还在生成/)
    const slow = taskId(r.text)
    assert.ok((await tool('get_task', { task_id: slow }, g2.plaintext)).error)
    for (let i = 0; i < 10 && !/已生成/.test(r.text); i++) r = await tool('get_task', { task_id: slow })
    assert.match(r.text, /已生成/); assert.equal(imagePosts, 3); delay = 0; process.env.YUNMENG_MCP_WAIT_MS = '5000'

    // ── 上游拒绝：退款，可以重试；结果未知：保留扣款，重复调用不再提交 ──
    const before = await getBalanceMicroCny(admin.id)
    mode = 'reject'; r = await tool('generate_image', { ...img, prompt: '拒', confirmed_cost: '0.06' }); assert.ok(r.error); assert.match(r.text, /没有扣费.*审核/)
    assert.equal(await getBalanceMicroCny(admin.id), before)
    mode = 'ok'; r = await tool('generate_image', { ...img, prompt: '拒', confirmed_cost: '0.06' }); assert.ok(!r.error); assert.equal(imagePosts, 5)
    mode = 'crash'; r = await tool('generate_image', { ...img, prompt: '崩', confirmed_cost: '0.06' }); assert.match(r.text, /待核对.*不要重新生成/)
    mode = 'ok'; r = await tool('generate_image', { ...img, prompt: '崩', confirmed_cost: '0.06' }); assert.match(r.text, /待核对/); assert.equal(imagePosts, 6)
    assert.equal(await getBalanceMicroCny(admin.id), before - 120_000)

    // ── 视频：报价、规格校验、只提交一次、查询、签名链接下载 ──
    const vid = { model: VID, prompt: '湖面', duration: 4 }
    assert.match((await tool('generate_video', vid)).text, /报价/); assert.ok((await tool('quote_video', { ...vid, confirmed_cost: '0.6496' })).error) // 报价工具不收付款参数
    r = await tool('quote_video', vid); assert.match(r.text, /4 秒 480p.*¥0\.6496/)
    assert.match((await tool('generate_video', { ...vid, duration: 3 })).text, /duration 必须|4–15/); assert.match((await tool('generate_video', { ...vid, resolution: '1080p' })).text, /1080p/)
    assert.match((await tool('generate_video', { ...vid, image_url: 'https://a.test/a.png' })).text, /报价/)
    assert.equal(videoPosts, 0)
    const vb = await getBalanceMicroCny(admin.id)
    const two = await Promise.all([1, 2].map(() => tool('generate_video', { ...vid, confirmed_cost: '0.6496' })))
    const vt = taskId(two[0].text); assert.match(vt, /^video_/); assert.equal(taskId(two[1].text), vt); assert.equal(videoPosts, 1)
    process.env.YUNMENG_MCP_WAIT_MS = '300'; assert.match((await tool('get_task', { task_id: vt })).text, /还在生成/); process.env.YUNMENG_MCP_WAIT_MS = '5000'
    assert.ok((await tool('get_task', { task_id: vt }, g2.plaintext)).error)
    videoState = 'succeeded'; r = await tool('get_task', { task_id: vt }); assert.match(r.text, /视频已生成/)
    assert.equal(vb - await getBalanceMicroCny(admin.id), 649_600)
    const token = /\/v1\/videos\/file\/(\S+)/.exec(r.text)![1]
    const get = (t: string) => file.GET(new Request('http://localhost/v1/videos/file/' + t, { headers: { 'X-Forwarded-For': '203.0.113.9' } }), { params: Promise.resolve({ token: t }) })
    const dl = await get(token); assert.equal(dl.status, 200); assert.equal(await dl.text(), 'MP4DATA'); assert.match(dl.headers.get('content-disposition')!, /\.mp4/)
    assert.equal((await get(token.slice(0, -2) + 'AA')).status, 404); assert.equal((await get(token.replace(vt, 'video_' + '0'.repeat(32)))).status, 404)
    assert.equal(L.openVideoLink(token, Date.now() + L.VIDEO_LINK_TTL_MS + 1000), null)
    videoState = 'failed'; const fb = await getBalanceMicroCny(admin.id)
    r = await tool('generate_video', { ...vid, prompt: '坏', confirmed_cost: '0.6496' }); assert.match(r.text, /失败，费用已全额退回/); assert.equal(await getBalanceMicroCny(admin.id), fb)
    /* E2E */
    console.log('MCP：握手、先报价后扣费、金额不符拦截、重复与并发只扣一次、慢任务、失败退款、待核对不重提、越权、视频签名下载 通过')
  } finally {
    E.setEgressTestHooks(null)
    await db.delete(S.unitCharges).where(eq(S.unitCharges.userId, admin.id))
    if (ids.length) await db.delete(S.unitModels).where(inArray(S.unitModels.id, ids))
    for (const u of people) { await db.delete(S.creditLedger).where(eq(S.creditLedger.userId, u.id)); await db.delete(S.apiKeys).where(eq(S.apiKeys.userId, u.id)); await db.delete(S.users).where(eq(S.users.id, u.id)) }
    upstream.close()
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
