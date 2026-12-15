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
const seen: Record<string, unknown>[] = []
const upstream = createServer({ key: tlsKey, cert }, async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(Buffer.from(c))
  res.setHeader('Content-Type', 'application/json')
  if (req.headers.authorization !== 'Bearer ' + IMG_KEY || req.url !== '/v1/images/generations') { res.statusCode = 401; res.end('{"error":{"message":"bad key"}}'); return }
  const b = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
  seen.push(b)
  if (mode === 'reject') { res.statusCode = 400; res.end(JSON.stringify({ error: { message: 'prompt rejected by safety system' } })); return }
  if (mode === 'crash') { res.statusCode = 500; res.end('{}'); return }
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

  E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55445, ca: cert, allowLoopback: true })
  const [admin] = await db.insert(S.users).values({ email: 'unit-' + suffix + '@test.local', role: 'admin' }).returning()
  const g = generateKey(); const [key] = await db.insert(S.apiKeys).values({ userId: admin.id, name: 'img', keyHash: g.hash, productGroup: 'unassigned' }).returning()
  const ids: string[] = []
  try {
    const rows = await db.insert(S.unitModels).values([
      { modelId: IMG, displayName: '测试生图', kind: 'image', unit: 'image', prices: { 标准: '0.2' }, actorId: admin.id },
      { modelId: MULTI, kind: 'image', unit: 'image', prices: { '1024x1024': '0.1', '1536x1024': '0.3' }, actorId: admin.id },
      { modelId: VIDEO, kind: 'video', unit: 'second', prices: { '480p': '0.4' }, actorId: admin.id },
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
    const cv = await U.configureUnitModel({ id: video.id, version: 1, costs: { '480p': '0.2' }, upstream: upstreamCfg, actorId: admin.id })
    await assert.rejects(() => U.setUnitStatus({ id: video.id, version: cv.version, live: true, actorId: admin.id }), /尚未开放/)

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

    // ── 草稿/视频/不存在的模型不可调用；错误密钥 401 ──
    assert.equal((await call({ model: VIDEO, prompt: 'x' })).status, 404)
    assert.equal((await call({ model: 'nope-' + suffix, prompt: 'x' })).status, 404)
    assert.equal((await call({ model: IMG, prompt: 'x' }, 'sk-wrong')).status, 401)

    // ── 下架后立即不可用；/v1/models 只列在售的生图 ──
    const listed = (await U.liveUnitModels()).map(x => x.id)
    assert.ok(listed.includes(IMG) && listed.includes(MULTI) && !listed.includes(VIDEO))
    const [cur] = await db.select().from(S.unitModels).where(eq(S.unitModels.id, img.id))
    await U.setUnitStatus({ id: img.id, version: cur.version, live: false, actorId: admin.id })
    assert.equal((await call({ model: IMG, prompt: 'x' })).status, 404)

    // ── 账目核对：流水合计 = 充值 − 已结算收入 ──
    const settled = await db.select().from(S.unitCharges).where(eq(S.unitCharges.userId, admin.id))
    const revenue = settled.filter(x => x.status === 'settled').reduce((s, x) => s + Number(x.revenueMicroCny), 0)
    assert.equal(await getBalanceMicroCny(admin.id), 1_500_000 - revenue)
    assert.ok(settled.every(x => x.status !== 'pending'))
    console.log('按张计费：上线条件、预扣、少出退差、拒绝退款、异常核对、并发不超额、多规格、下架即停 通过')
  } finally {
    E.setEgressTestHooks(null)
    await db.delete(S.unitCharges).where(eq(S.unitCharges.userId, admin.id))
    if (ids.length) await db.delete(S.unitModels).where(inArray(S.unitModels.id, ids))
    await db.delete(S.creditLedger).where(eq(S.creditLedger.userId, admin.id)); await db.delete(S.apiKeys).where(eq(S.apiKeys.userId, admin.id)); await db.delete(S.users).where(eq(S.users.id, admin.id))
    upstream.close()
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
