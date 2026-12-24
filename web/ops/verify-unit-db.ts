/**
 * 3D 按张计费验收（零外网）：本机 HTTPS 假上游扮演生图接口。
 * 覆盖：价格换算、毛利校验、上线条件、预扣占用余额、按实际张数结算与退差、上游拒绝全额退款、
 *      上游异常转核对并人工结算、余额不足、并发预扣不超额、多规格选择、/v1/models 展示。
 * 运行：tsx --conditions=react-server ops/verify-unit-db.ts
 */
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:https'

const IMG_KEY = 'sk-img-' + randomBytes(8).toString('hex')
process.env.YUNMENG_ROUTE_KEY_IMG = IMG_KEY
process.env.YUNMENG_EGRESS_ALLOWLIST = JSON.stringify([{ provider: 'fixture-img', origin: 'https://img.fixture.test', protocol: 'openai', authStyle: 'bearer' }])
process.env.YUNMENG_LIVE_GATEWAY = 'on'; process.env.YUNMENG_PUBLIC_GATEWAY = 'on'

const dir = mkdtempSync(join(tmpdir(), 'yunmeng-tls-'))
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=img.fixture.test', '-addext', 'subjectAltName=DNS:img.fixture.test', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' })
const cert = readFileSync(join(dir, 'cert.pem'), 'utf8'), tlsKey = readFileSync(join(dir, 'key.pem'), 'utf8')
rmSync(dir, { recursive: true, force: true })

const suffix = randomUUID().slice(0, 8)
const IMG = 'img-' + suffix, MULTI = 'img-multi-' + suffix, VIDEO = 'video-' + suffix
let mode = 'ok', returned = -1
// 按分辨率计价：dims 设了就返回真实像素为 dims 的图片；via 决定用 base64 还是本站可取回的链接。
let dims: [number, number][] = [], via: 'b64' | 'url' = 'b64'
const pngOf = ([w, h]: [number, number]) => { const b = Buffer.alloc(24); b.write('\x89PNG\r\n\x1a\n', 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b }
const seen: Record<string, unknown>[] = []
// 假视频上游：任务状态由 videoState 控制；actualSeconds 模拟上游实际时长。
const jobs = new Map<string, { seconds: string; status: string }>()
let videoMode = 'ok', jobSeq = 0, gets = 0
function videoUpstream(method: string, url: string, chunks: Buffer[], res: import('node:http').ServerResponse) {
  if (method === 'POST' && url === '/v1/videos') {
    const b = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
    seen.push(b)
    if (videoMode === 'reject') { res.statusCode = 400; res.end(JSON.stringify({ error: { message: 'moderation_blocked' } })); return }
    if (videoMode === 'crash') { res.statusCode = 502; res.end('{}'); return }
    const id = 'vid_UP' + (++jobSeq)
    jobs.set(id, { seconds: String(b.seconds), status: 'queued' })
    res.end(JSON.stringify({ id, object: 'video', model: b.model, status: 'queued', progress: 0, seconds: b.seconds, size: b.size ?? '720x1280', created_at: 1 })); return
  }
  const m = /^\/v1\/videos\/(vid_UP\d+)(\/content(\?variant=thumbnail)?)?$/.exec(url)
  const job = m ? jobs.get(m[1]) : undefined
  if (method !== 'GET' || !m || !job) { res.statusCode = 404; res.end('{"error":{"message":"not found"}}'); return }
  if (m[2]) { res.setHeader('Content-Type', m[3] ? 'image/webp' : 'video/mp4'); res.end(m[3] ? 'THUMB' : 'MP4DATA'); return }
  gets++
  res.end(JSON.stringify({ id: m[1], object: 'video', status: job.status, progress: job.status === 'completed' ? 100 : 50, seconds: job.seconds, size: '1280x720', ...(job.status === 'failed' ? { error: { code: 'generation_failed', message: 'failed for sk-abcdefghijklmnop' } } : {}) }))
}
const upstream = createServer({ key: tlsKey, cert }, async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(Buffer.from(c))
  res.setHeader('Content-Type', 'application/json')
  if (req.headers.authorization !== 'Bearer ' + IMG_KEY) { res.statusCode = 401; res.end('{"error":{"message":"bad key"}}'); return }
  if (req.url?.startsWith('/v1/videos')) { videoUpstream(req.method!, req.url, chunks, res); return }
  const made = /^\/made\/(\d+)x(\d+)-/.exec(req.url ?? '')
  if (made) { res.setHeader('Content-Type', 'image/png'); res.end(pngOf([Number(made[1]), Number(made[2])])); return }
  if (req.url !== '/v1/images/generations') { res.statusCode = 404; res.end('{}'); return }
  const b = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
  seen.push(b)
  if (mode === 'reject') { res.statusCode = 400; res.end(JSON.stringify({ error: { message: 'prompt rejected by safety system' } })); return }
  if (mode === 'crash') { res.statusCode = 500; res.end('{}'); return }
  if (dims.length) { res.end(JSON.stringify({ created: 1, data: dims.map(x => via === 'b64' ? { b64_json: pngOf(x).toString('base64') } : { url: 'https://img.fixture.test/made/' + x[0] + 'x' + x[1] + '-' + randomUUID() + '.png' }) })); return }
  const n = returned >= 0 ? returned : Number(b.n ?? 1)
  res.end(JSON.stringify({ created: 1, data: Array.from({ length: n }, (_, i) => ({ url: 'https://cdn.fixture.test/' + i + '.png' })), usage: { total_tokens: 4160 * n } }))
})

async function main() {
  await new Promise<void>(r => upstream.listen(55445, '127.0.0.1', r))
  const { db } = await import('../lib/db')
  const { eq, inArray } = await import('drizzle-orm')
  const S = await import('../lib/db/schema')
  const E = await import('../lib/gateway/egress')
  const U = await import('../lib/billing/unit')
  const { handleImages, parseImageRequest, pickVariant } = await import('../lib/gateway/images')
  const V = await import('../lib/gateway/videos')
  const { appendLedger, getBalanceMicroCny } = await import('../lib/credits')
  const { generateKey } = await import('../lib/keys')

  // ── 纯函数 ──
  assert.equal(U.unitAmount('0.05', 1), 50_000); assert.equal(U.unitAmount('0.2', 4), 800_000); assert.equal(U.unitAmount('1.234567', 3), 3_703_701)
  assert.throws(() => U.unitAmount('0.2', 0)); assert.throws(() => U.unitAmount('0.2', 1.5))
  assert.equal(U.checkUnitMargin({ a: '1' }, { a: '0.95' }), null)
  assert.match(String(U.checkUnitMargin({ a: '1' }, { a: '0.951' })), /毛利不足/)
  assert.match(String(U.checkUnitMargin({ a: '1', b: '2' }, { a: '0.5' })), /缺少成本/)
  assert.match(String(U.checkUnitMargin({ a: '1' }, null)), /缺少成本/)
  assert.equal(parseImageRequest({ model: 'm', prompt: 'cat' }).n, 1)
  assert.throws(() => parseImageRequest({ model: 'm', prompt: 'cat', n: 11 }), /n 必须/)
  assert.throws(() => parseImageRequest({ model: 'm', prompt: '' }), /prompt/)
  assert.throws(() => parseImageRequest({ model: 'm', prompt: 'x', stream: true }), /流式/)
  assert.deepEqual(Object.keys(parseImageRequest({ model: 'm', prompt: 'x', size: '1024x1024', evil: 1 }).payload).sort(), ['n', 'prompt', 'size'])
  assert.equal(pickVariant({ 标准: '0.2' }, {}), '标准')
  assert.equal(pickVariant({ '1024x1024': '0.2', '1536x1024': '0.3' }, { size: '1536x1024' }), '1536x1024')
  assert.throws(() => pickVariant({ '1024x1024': '0.2', hd: '0.3' }, { size: '512x512' }), /指定规格/)

  assert.equal(V.parseVideoRequest({ model: 'm', prompt: 'x' }).seconds, 4)
  assert.equal(V.parseVideoRequest({ model: 'm', prompt: 'x', seconds: 8 }).payload.seconds, '8')
  assert.throws(() => V.parseVideoRequest({ model: 'm', prompt: 'x', seconds: '61' }), /seconds/)
  assert.throws(() => V.parseVideoRequest({ model: 'm', prompt: 'x', seconds: '4.5' }), /seconds/)
  assert.throws(() => V.parseVideoRequest({ model: 'm', prompt: 'x', remix: 1 }), /不支持/)
  assert.throws(() => V.parseVideoRequest({ model: 'm', prompt: 'x', input_reference: { image_url: 'http://x' } }), /input_reference/)
  const vp = { '480p': '0.4', '720p': '0.9', '480p 有参考': '0.5', '720p 有参考': '1' }
  assert.equal(V.pickVideoVariant(vp, V.parseVideoRequest({ model: 'm', prompt: 'x', size: '1280x720' })), '720p')
  assert.equal(V.pickVideoVariant(vp, V.parseVideoRequest({ model: 'm', prompt: 'x', size: '854x480', input_reference: { image_url: 'data:image/png;base64,AA' } })), '480p') // 图片参考按无视频参考价
  assert.throws(() => V.pickVideoVariant(vp, V.parseVideoRequest({ model: 'm', prompt: 'x' })), /size/)
  assert.equal(V.pickVideoVariant({ 标准: '0.3' }, V.parseVideoRequest({ model: 'm', prompt: 'x', size: '720x1280' })), '标准')

  E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55445, ca: cert, allowLoopback: true })
  const [admin] = await db.insert(S.users).values({ email: 'unit-' + suffix + '@test.local', role: 'admin' }).returning()
  const g = generateKey(); await db.insert(S.apiKeys).values({ userId: admin.id, name: 'img', keyHash: g.hash, productGroup: 'unassigned' })
  const ids: string[] = []
  try {
    const rows = await db.insert(S.unitModels).values([
      { modelId: IMG, displayName: '测试生图', kind: 'image', unit: 'image', prices: { 标准: '0.2' }, actorId: admin.id },
      { modelId: MULTI, kind: 'image', unit: 'image', prices: { '1024x1024': '0.1', '1536x1024': '0.3' }, actorId: admin.id },
      { modelId: VIDEO, kind: 'video', unit: 'second', prices: { '480p': '0.4', '720p': '0.9' }, actorId: admin.id },
    ]).returning()
    ids.push(...rows.map(r => r.id))
    const [img, multi, video] = rows
    const upstreamCfg = { provider: 'fixture-img', origin: 'https://img.fixture.test', upstreamModel: 'gpt-image-1', credentialRef: 'YUNMENG_ROUTE_KEY_IMG', authStyle: 'bearer' as const }

    // ── 上线条件 ──
    await assert.rejects(() => U.setUnitStatus({ id: img.id, version: 1, live: true, actorId: admin.id }), /缺少成本/)
    await assert.rejects(() => U.configureUnitModel({ id: img.id, version: 1, costs: { 标准: '0.195' }, upstream: upstreamCfg, actorId: admin.id }), /毛利不足/)
    await assert.rejects(() => U.configureUnitModel({ id: img.id, version: 1, costs: { 标准: '0.1' }, upstream: { ...upstreamCfg, origin: 'https://evil.test' }, actorId: admin.id }), /出口授权/)
    await assert.rejects(() => U.configureUnitModel({ id: img.id, version: 1, costs: { 标准: '0.1' }, upstream: { ...upstreamCfg, credentialRef: 'sk-plain' }, actorId: admin.id }), /凭据引用/)
    const c1 = await U.configureUnitModel({ id: img.id, version: 1, costs: { 标准: '0.1' }, upstream: upstreamCfg, actorId: admin.id })
    await assert.rejects(() => U.configureUnitModel({ id: img.id, version: 1, costs: { 标准: '0.1' }, upstream: upstreamCfg, actorId: admin.id }), /刷新/)
    const live = await U.setUnitStatus({ id: img.id, version: c1.version, live: true, actorId: admin.id })
    await assert.rejects(() => U.configureUnitModel({ id: img.id, version: live.version, costs: { 标准: '0.1' }, upstream: upstreamCfg, actorId: admin.id }), /先下架/)
    const cm = await U.configureUnitModel({ id: multi.id, version: 1, costs: { '1024x1024': '0.05', '1536x1024': '0.2' }, upstream: upstreamCfg, actorId: admin.id })
    await U.setUnitStatus({ id: multi.id, version: cm.version, live: true, actorId: admin.id })
    const cv = await U.configureUnitModel({ id: video.id, version: 1, costs: { '480p': '0.2', '720p': '0.5' }, upstream: { ...upstreamCfg, upstreamModel: 'sora-2' }, actorId: admin.id })
    await U.setUnitStatus({ id: video.id, version: cv.version, live: true, actorId: admin.id })

    const call = (body: unknown, k = g.plaintext) => handleImages(new Request('http://localhost/v1/images/generations', { method: 'POST', headers: { Authorization: 'Bearer ' + k, 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.' + (1 + Math.floor(Math.random() * 200)) }, body: JSON.stringify(body) }))
    const charge = async (res: Response) => { const id = res.headers.get('x-request-id')!; const [c] = await db.select().from(S.unitCharges).where(eq(S.unitCharges.requestId, id)); return c }

    // ── 余额不足 ──
    let r = await call({ model: IMG, prompt: 'cat' })
    assert.equal(r.status, 402)
    await appendLedger({ userId: admin.id, deltaMicroCny: 1_000_000, type: 'adjustment', note: 'fixture' })

    // ── 正常：预扣 3 张，返回 3 张 ──
    r = await call({ model: IMG, prompt: 'cat', n: 3, size: '1024x1024' })
    assert.equal(r.status, 200)
    const body = await r.json() as { data: unknown[]; model: string }
    assert.equal(body.data.length, 3); assert.equal(body.model, IMG)
    assert.equal(seen.at(-1)!.model, 'gpt-image-1'); assert.equal(seen.at(-1)!.n, 3)
    let c = await charge(r); assert.equal(c.status, 'settled'); assert.equal(c.revenueMicroCny, 600_000); assert.equal(c.costMicroCny, 300_000); assert.deepEqual(c.upstreamUsage, { total_tokens: 12480 })
    assert.equal(await getBalanceMicroCny(admin.id), 400_000)

    // ── 少出退差：要 2 张只给 1 张 ──
    returned = 1
    r = await call({ model: IMG, prompt: 'cat', n: 2 }); assert.equal(r.status, 200)
    c = await charge(r); assert.equal(c.status, 'settled'); assert.equal(c.revenueMicroCny, 200_000); assert.equal(c.units, 1)
    assert.equal(await getBalanceMicroCny(admin.id), 200_000)
    returned = -1

    // ── 上游拒绝：全额退款，错误原因透传且脱敏 ──
    mode = 'reject'
    r = await call({ model: IMG, prompt: 'bad' }); assert.equal(r.status, 400)
    assert.match(JSON.stringify(await r.json()), /safety/)
    c = await charge(r); assert.equal(c.status, 'refunded'); assert.equal(await getBalanceMicroCny(admin.id), 200_000)

    // ── 上游异常：扣款保留、转核对；人工按 1 张结算后退回差额 ──
    mode = 'crash'
    r = await call({ model: IMG, prompt: 'x' }); assert.equal(r.status, 503)
    c = await charge(r); assert.equal(c.status, 'review'); assert.equal(await getBalanceMicroCny(admin.id), 0)
    assert.equal(await U.settleUnits(c.requestId, 1), 'settled')
    assert.equal(await U.refundUnits(c.requestId, 'again'), 'settled') // 已结清不再变化
    assert.equal(await getBalanceMicroCny(admin.id), 0)
    r = await call({ model: IMG, prompt: 'x' }); assert.equal(r.status, 402)
    mode = 'ok'

    // ── 并发预扣不超额：余额 0.5 元，10 个并发 1 张（0.2 元）请求最多成功 2 个 ──
    await appendLedger({ userId: admin.id, deltaMicroCny: 500_000, type: 'adjustment', note: 'fixture' })
    const many = await Promise.all(Array.from({ length: 10 }, () => call({ model: IMG, prompt: 'c' })))
    assert.equal(many.filter(x => x.status === 200).length, 2); assert.equal(many.filter(x => x.status === 402).length, 8)
    assert.equal(await getBalanceMicroCny(admin.id), 100_000)

    // ── 多规格：按 size 选价；未匹配要求指定 ──
    r = await call({ model: MULTI, prompt: 'x', size: '1024x1024' }); assert.equal(r.status, 200)
    c = await charge(r); assert.equal(c.variant, '1024x1024'); assert.equal(c.revenueMicroCny, 100_000)
    r = await call({ model: MULTI, prompt: 'x', size: '512x512' }); assert.equal(r.status, 400)

    // ── 按分辨率计价：归档、发给上游的尺寸、拒绝不扣费、实际像素不够时少收 ──
    await appendLedger({ userId: admin.id, deltaMicroCny: 10_000_000, type: 'adjustment', note: 'fixture' })
    const RES = 'img-res-' + suffix, mediaDir = mkdtempSync(join(tmpdir(), 'yunmeng-media-')), oldDir = process.env.YUNMENG_MEDIA_DIR, oldSecret = process.env.AUTH_SECRET
    process.env.AUTH_SECRET = oldSecret ?? randomBytes(32).toString('hex')
    const [resRow] = await db.insert(S.unitModels).values({ modelId: RES, kind: 'image', unit: 'image', prices: { '1K': '0.2', '2K': '0.3', '4K': '0.4' }, actorId: admin.id }).returning(); ids.push(resRow.id)
    const cr = await U.configureUnitModel({ id: resRow.id, version: 1, costs: { '1K': '0.03', '2K': '0.03', '4K': '0.03' }, upstream: upstreamCfg, actorId: admin.id })
    await U.setUnitStatus({ id: resRow.id, version: cr.version, live: true, actorId: admin.id })
    const shot = async (size: string | undefined, out: [number, number][], n = out.length) => {
      dims = out
      const start = await getBalanceMicroCny(admin.id), got = await call({ model: RES, prompt: 'x', n, ...(size ? { size } : {}) })
      return { res: got, paid: start - await getBalanceMicroCny(admin.id), sent: seen.at(-1)!.size }
    }
    try {
      for (const mode2 of ['b64', 'url'] as const) {
        via = mode2
        if (mode2 === 'url') { process.env.YUNMENG_MEDIA_DIR = mediaDir; process.env.YUNMENG_MEDIA_MIN_FREE_MB = '1' }
        let s = await shot(undefined, [[1024, 1024]]); assert.equal(s.res.status, 200); assert.equal(s.paid, 200_000); assert.equal(s.sent, '1024x1024')
        s = await shot('2K', [[2048, 2048]]); assert.equal(s.paid, 300_000); assert.equal(s.sent, '2048x2048'); assert.equal((await charge(s.res)).variant, '2K')
        s = await shot('3840x2160', [[3840, 2160]]); assert.equal(s.paid, 400_000); assert.equal(s.sent, '3840x2160')
        s = await shot('4K', [[1254, 1254]]); assert.equal(s.paid, 200_000, '4K 只出 1K，按 1K 收')
        c = await charge(s.res); assert.equal(c.status, 'settled'); assert.equal(c.revenueMicroCny, 200_000); assert.equal(c.costMicroCny, 30_000); assert.match(c.reason ?? '', /实际分辨率/)
        s = await shot('4K', [[2880, 2880], [2048, 2048]]); assert.equal(s.paid, 700_000, '两张各按各的档位')
        s = await shot('4K', [[1254, 1254]], 3); assert.equal(s.paid, 200_000, '少出又降档')
        s = await shot('1K', [[2880, 2880]]); assert.equal(s.paid, 200_000, '不会多收')
      }
      // 代理档用户降档：按代理价的低档收（0.2 × 80%）
      const oldRef = process.env.YUNMENG_REFERRAL; process.env.YUNMENG_REFERRAL = 'on'
      await db.update(S.users).set({ priceTier: 'agent' }).where(eq(S.users.id, admin.id))
      try { assert.equal((await shot('4K', [[2880, 2880]])).paid, 320_000); assert.equal((await shot('4K', [[1254, 1254]])).paid, 160_000) } finally {
        await db.update(S.users).set({ priceTier: 'standard' }).where(eq(S.users.id, admin.id))
        if (oldRef === undefined) delete process.env.YUNMENG_REFERRAL; else process.env.YUNMENG_REFERRAL = oldRef
      }
      // 被邀请人出图：佣金按各自档位的「标准价 − 代理价」（两成）算，降档、少出时跟着减
      const [inviter] = await db.insert(S.users).values({ email: 'unit-inviter-' + suffix + '@test.local' }).returning()
      await db.update(S.users).set({ invitedBy: inviter.id }).where(eq(S.users.id, admin.id)); process.env.YUNMENG_REFERRAL = 'on'
      try {
        await db.insert(S.creditLedger).values({ userId: admin.id, deltaMicroCny: 100_000_000, type: 'topup', note: 'fixture' })
        const cases: [string, [number, number][], number, number, number][] = [
          ['1K', [[1254, 1254]], 1, 200_000, 40_000], ['2K', [[2048, 2048]], 1, 300_000, 60_000], ['4K', [[3840, 2160]], 1, 400_000, 80_000],
          ['4K', [[2048, 2048]], 1, 300_000, 60_000], ['4K', [[1254, 1254]], 1, 200_000, 40_000], ['4K', [[2880, 2880], [2048, 2048]], 2, 700_000, 140_000], ['4K', [[1254, 1254]], 3, 200_000, 40_000],
        ]
        for (const [size, out, n, paid, commission] of cases) {
          const s = await shot(size, out, n), label = size + ' → ' + out.join(' / '); assert.equal(s.paid, paid, label)
          const [row] = await db.select().from(S.commissions).where(eq(S.commissions.requestId, (await charge(s.res)).requestId))
          assert.equal(row.revenueMicroCny, paid, label); assert.equal(row.amountMicroCny, commission, label); assert.equal(row.inviterId, inviter.id)
        }
      } finally {
        await appendLedger({ userId: admin.id, deltaMicroCny: -100_000_000, type: 'adjustment', note: 'fixture' })
        await db.delete(S.commissions).where(eq(S.commissions.inviterId, inviter.id))
        await db.update(S.users).set({ invitedBy: null }).where(eq(S.users.id, admin.id)); await db.delete(S.users).where(eq(S.users.id, inviter.id))
        if (oldRef === undefined) delete process.env.YUNMENG_REFERRAL; else process.env.YUNMENG_REFERRAL = oldRef
      }
      // 图片取不回来（没开本站存储）：按下单档位收
      delete process.env.YUNMENG_MEDIA_DIR
      assert.equal((await shot('4K', [[1254, 1254]])).paid, 400_000)
      const sentBefore = seen.length
      for (const size of ['4096x4096', '8K', 'huge']) { const s = await shot(size, [[1024, 1024]]); assert.equal(s.res.status, 400, size); assert.equal(s.paid, 0) }
      assert.equal(seen.length, sentBefore, '拒绝的请求不发给上游')
    } finally {
      dims = []; via = 'b64'; delete process.env.YUNMENG_MEDIA_MIN_FREE_MB
      if (oldDir === undefined) delete process.env.YUNMENG_MEDIA_DIR; else process.env.YUNMENG_MEDIA_DIR = oldDir
      if (oldSecret === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = oldSecret
      rmSync(mediaDir, { recursive: true, force: true })
    }

    // ── 视频模型不能走生图接口；不存在的模型；错误密钥 401 ──
    assert.equal((await call({ model: VIDEO, prompt: 'x' })).status, 404)
    assert.equal((await call({ model: 'nope-' + suffix, prompt: 'x' })).status, 404)
    assert.equal((await call({ model: IMG, prompt: 'x' }, 'sk-wrong')).status, 401)

    // ── 视频：创建预扣 秒数×单价 → 查询完成按实际秒数结算（少出退差）→ 下载 ──
    await appendLedger({ userId: admin.id, deltaMicroCny: 20_000_000, type: 'adjustment', note: 'fixture' })
    const vreq = (method: string, path: string, body?: unknown, k = g.plaintext) => new Request('http://localhost' + path, { method, headers: { Authorization: 'Bearer ' + k, 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.' + (1 + Math.floor(Math.random() * 200)) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const before = await getBalanceMicroCny(admin.id)
    r = await V.createVideo(vreq('POST', '/v1/videos', { model: VIDEO, prompt: 'cat', seconds: '8', size: '1280x720' }))
    assert.equal(r.status, 200)
    const job = await r.json() as { id: string; status: string; model: string }
    assert.match(job.id, /^video_[0-9a-f]{32}$/); assert.equal(job.status, 'queued'); assert.equal(job.model, VIDEO)
    assert.equal(seen.at(-1)!.model, 'sora-2'); assert.equal(seen.at(-1)!.seconds, '8')
    assert.equal(await getBalanceMicroCny(admin.id), before - 7_200_000) // 8 秒 × 0.9
    assert.equal((await V.downloadVideo(vreq('GET', '/v1/videos/' + job.id + '/content'), job.id)).status, 409)
    let q = await V.retrieveVideo(vreq('GET', '/v1/videos/' + job.id), job.id)
    assert.equal(q.status, 200); assert.equal((await q.json() as { status: string }).status, 'queued')
    // 其他用户的密钥查不到
    const g2 = generateKey(); const [u2] = await db.insert(S.users).values({ email: 'unit2-' + suffix + '@test.local' }).returning()
    await db.insert(S.apiKeys).values({ userId: u2.id, name: 'x', keyHash: g2.hash, productGroup: 'unassigned' })
    try { assert.equal((await V.retrieveVideo(vreq('GET', '/v1/videos/' + job.id, undefined, g2.plaintext), job.id)).status, 404) }
    finally { await db.delete(S.apiKeys).where(eq(S.apiKeys.userId, u2.id)); await db.delete(S.users).where(eq(S.users.id, u2.id)) }
    jobs.get('vid_UP1')!.status = 'completed'; jobs.get('vid_UP1')!.seconds = '6'
    q = await V.retrieveVideo(vreq('GET', '/v1/videos/' + job.id), job.id)
    const done = await q.json() as { status: string; id: string }
    assert.equal(done.status, 'completed'); assert.equal(done.id, job.id); assert.ok(!JSON.stringify(done).includes('vid_UP'))
    assert.equal(await getBalanceMicroCny(admin.id), before - 5_400_000) // 实际 6 秒，退回 2 秒
    let d = await V.downloadVideo(vreq('GET', '/v1/videos/' + job.id + '/content'), job.id)
    assert.equal(d.status, 200); assert.equal(d.headers.get('content-type'), 'video/mp4'); assert.equal(await d.text(), 'MP4DATA')
    d = await V.downloadVideo(vreq('GET', '/v1/videos/' + job.id + '/content?variant=thumbnail'), job.id)
    assert.equal(await d.text(), 'THUMB')
    assert.equal((await V.downloadVideo(vreq('GET', '/v1/videos/' + job.id + '/content?variant=../x'), job.id)).status, 400)
    // 重复查询不重复结算
    await V.retrieveVideo(vreq('GET', '/v1/videos/' + job.id), job.id)
    assert.equal(await getBalanceMicroCny(admin.id), before - 5_400_000)

    // ── 视频失败：全额退款，对外 failed，错误脱敏 ──
    const b2 = await getBalanceMicroCny(admin.id)
    r = await V.createVideo(vreq('POST', '/v1/videos', { model: VIDEO, prompt: 'x', size: '854x480' }))
    const job2 = await r.json() as { id: string }
    assert.equal(await getBalanceMicroCny(admin.id), b2 - 1_600_000) // 默认 4 秒 × 0.4
    jobs.get('vid_UP2')!.status = 'failed'
    const f = await (await V.retrieveVideo(vreq('GET', '/v1/videos/' + job2.id), job2.id)).json() as { status: string; error: { message: string } }
    assert.equal(f.status, 'failed'); assert.ok(!f.error.message.includes('abcdefghijklmnop'))
    assert.equal(await getBalanceMicroCny(admin.id), b2)

    // ── 用户不来查询：补查结算 ──
    r = await V.createVideo(vreq('POST', '/v1/videos', { model: VIDEO, prompt: 'x', size: '854x480', seconds: 4 }))
    jobs.get('vid_UP3')!.status = 'completed'
    await db.update(S.unitCharges).set({ updatedAt: new Date(Date.now() - 60_000) }).where(eq(S.unitCharges.upstreamJobId, 'vid_UP3'))
    const rec = await V.reconcileVideoJobs(50)
    assert.ok(rec.settled >= 1)
    const [c3] = await db.select().from(S.unitCharges).where(eq(S.unitCharges.upstreamJobId, 'vid_UP3'))
    assert.equal(c3.status, 'settled'); assert.equal(c3.revenueMicroCny, 1_600_000)

    // ── 视频创建：上游拒绝退款、上游异常转核对、规格缺失 400 ──
    videoMode = 'reject'
    const b4 = await getBalanceMicroCny(admin.id)
    assert.equal((await V.createVideo(vreq('POST', '/v1/videos', { model: VIDEO, prompt: 'x', size: '854x480' }))).status, 400)
    assert.equal(await getBalanceMicroCny(admin.id), b4)
    videoMode = 'crash'
    assert.equal((await V.createVideo(vreq('POST', '/v1/videos', { model: VIDEO, prompt: 'x', size: '854x480' }))).status, 503)
    assert.equal(await getBalanceMicroCny(admin.id), b4 - 1_600_000)
    videoMode = 'ok'
    assert.equal((await V.createVideo(vreq('POST', '/v1/videos', { model: VIDEO, prompt: 'x' }))).status, 400)
    assert.equal((await V.retrieveVideo(vreq('GET', '/v1/videos/video_' + 'a'.repeat(32)), 'video_' + 'a'.repeat(32))).status, 404)
    assert.ok(gets > 0)

    // ── 下架后立即不可用；/v1/models 列出在售的生图与视频 ──
    const listed = (await U.liveUnitModels()).map(x => x.id)
    assert.ok(listed.includes(IMG) && listed.includes(MULTI) && listed.includes(VIDEO))
    const [cur] = await db.select().from(S.unitModels).where(eq(S.unitModels.id, img.id))
    await U.setUnitStatus({ id: img.id, version: cur.version, live: false, actorId: admin.id })
    assert.equal((await call({ model: IMG, prompt: 'x' })).status, 404)

    // ── 账目核对：流水合计 = 充值 − 已结算收入 ──
    const settled = await db.select().from(S.unitCharges).where(eq(S.unitCharges.userId, admin.id))
    const revenue = settled.filter(x => x.status === 'settled').reduce((s, x) => s + Number(x.revenueMicroCny), 0)
    const held = settled.filter(x => x.status === 'review').reduce((s, x) => s + Number(x.heldMicroCny), 0)
    assert.equal(await getBalanceMicroCny(admin.id), 31_500_000 - revenue - held)
    assert.ok(settled.every(x => x.status !== 'pending'))
    assert.equal(settled.filter(x => x.status === 'review').length, 1) // 视频创建异常，扣款保留待核对
    console.log('按张/按秒计费：上线条件、预扣、少出退差、拒绝退款、异常核对、并发不超额、多规格、视频任务查询结算/下载/补查/越权、下架即停 通过')
  } finally {
    assert.equal(V.parseVideoRequest({ model: 'm', prompt: 'x' }).seconds, 4)
  assert.equal(V.parseVideoRequest({ model: 'm', prompt: 'x', seconds: 8 }).payload.seconds, '8')
  assert.throws(() => V.parseVideoRequest({ model: 'm', prompt: 'x', seconds: '61' }), /seconds/)
  assert.throws(() => V.parseVideoRequest({ model: 'm', prompt: 'x', seconds: '4.5' }), /seconds/)
  assert.throws(() => V.parseVideoRequest({ model: 'm', prompt: 'x', remix: 1 }), /不支持/)
  assert.throws(() => V.parseVideoRequest({ model: 'm', prompt: 'x', input_reference: { image_url: 'http://x' } }), /input_reference/)
  const vp = { '480p': '0.4', '720p': '0.9', '480p 有参考': '0.5', '720p 有参考': '1' }
  assert.equal(V.pickVideoVariant(vp, V.parseVideoRequest({ model: 'm', prompt: 'x', size: '1280x720' })), '720p')
  assert.equal(V.pickVideoVariant(vp, V.parseVideoRequest({ model: 'm', prompt: 'x', size: '854x480', input_reference: { image_url: 'data:image/png;base64,AA' } })), '480p') // 图片参考按无视频参考价
  assert.throws(() => V.pickVideoVariant(vp, V.parseVideoRequest({ model: 'm', prompt: 'x' })), /size/)
  assert.equal(V.pickVideoVariant({ 标准: '0.3' }, V.parseVideoRequest({ model: 'm', prompt: 'x', size: '720x1280' })), '标准')

  E.setEgressTestHooks(null)
    await db.delete(S.unitCharges).where(eq(S.unitCharges.userId, admin.id))
    if (ids.length) await db.delete(S.unitModels).where(inArray(S.unitModels.id, ids))
    await db.delete(S.creditLedger).where(eq(S.creditLedger.userId, admin.id)); await db.delete(S.apiKeys).where(eq(S.apiKeys.userId, admin.id)); await db.delete(S.users).where(eq(S.users.id, admin.id))
    upstream.close()
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
