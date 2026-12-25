/**
 * 音频接口验收（零外网）：本机 HTTPS 假上游扮演泽西音频接口。
 * 覆盖：参数校验、预扣上限、按上游计费数量结算退差、带参考视频价、失败退款、上游拒绝/异常、读不出用量转核对、
 *      上游欠费不结算、越权、下载与本站保存、补查（视频补查不碰音频）、价目表导入、代理价。
 * 运行：tsx --conditions=react-server ops/verify-audio-db.ts
 */
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:https'

const KEY = 'sk-audio-' + randomBytes(8).toString('hex')
process.env.YUNMENG_ROUTE_KEY_AUDIO = KEY
process.env.YUNMENG_EGRESS_ALLOWLIST = JSON.stringify([{ provider: 'fixture-audio', origin: 'https://audio.fixture.test', protocol: 'openai', authStyle: 'bearer' }])
process.env.YUNMENG_LIVE_GATEWAY = 'on'; process.env.YUNMENG_PUBLIC_GATEWAY = 'on'
const mediaDir = mkdtempSync(join(tmpdir(), 'yunmeng-audio-'))
process.env.YUNMENG_MEDIA_DIR = mediaDir; process.env.YUNMENG_MEDIA_MIN_FREE_MB = '1'

const dir = mkdtempSync(join(tmpdir(), 'yunmeng-tls-'))
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=audio.fixture.test', '-addext', 'subjectAltName=DNS:audio.fixture.test', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' })
const cert = readFileSync(join(dir, 'cert.pem'), 'utf8'), tlsKey = readFileSync(join(dir, 'key.pem'), 'utf8')
rmSync(dir, { recursive: true, force: true })

const suffix = randomUUID().slice(0, 8), GEN = 'seed-audio-' + suffix, TTS = 'seed-tts-' + suffix
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(200, 1)])
const jobs = new Map<string, Record<string, unknown>>(), seen: { body: Record<string, unknown>; idem: unknown }[] = []
let mode: 'ok' | 'reject' | 'crash' = 'ok', seq = 0, contentGets = 0
const upstream = createServer({ key: tlsKey, cert }, async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(Buffer.from(c))
  res.setHeader('Content-Type', 'application/json')
  if (req.headers.authorization !== 'Bearer ' + KEY) { res.statusCode = 401; res.end('{}'); return }
  if (req.method === 'POST' && req.url === '/v1/audio/generations') {
    if (mode === 'reject') { res.statusCode = 400; res.end(JSON.stringify({ error: { message: 'voice_id not found' } })); return }
    if (mode === 'crash') { res.statusCode = 502; res.end('{}'); return }
    seen.push({ body: JSON.parse(Buffer.concat(chunks).toString()), idem: req.headers['idempotency-key'] })
    const id = 'task_UP' + (++seq); jobs.set(id, { status: 'pending' })
    res.statusCode = 202; res.end(JSON.stringify({ data: [{ task_id: id, status: 'pending' }] })); return
  }
  const m = /^\/v1\/audio\/tasks\/(task_UP\d+)(\/content)?$/.exec(req.url ?? ''), job = m && jobs.get(m[1])
  if (!m || !job) { res.statusCode = 404; res.end('{}'); return }
  if (m[2]) { contentGets++; res.setHeader('Content-Type', 'audio/mpeg'); res.end(MP3); return }
  res.end(JSON.stringify({ data: { task_id: m[1], ...job } }))
})

async function main() {
  await new Promise<void>(r => upstream.listen(55446, '127.0.0.1', r))
  const { db } = await import('../lib/db')
  const { eq, inArray } = await import('drizzle-orm')
  const S = await import('../lib/db/schema')
  const E = await import('../lib/gateway/egress')
  const U = await import('../lib/billing/unit')
  const A = await import('../lib/gateway/audio')
  const P = await import('../lib/gateway/audio-request')
  const V = await import('../lib/gateway/videos')
  const { parseSheet } = await import('../lib/pricing/excel/validate')
  const { appendLedger, getBalanceMicroCny } = await import('../lib/credits')
  const { generateKey } = await import('../lib/keys')

  // ── 解析与预扣上限 ──
  assert.equal(P.heldKchars('a'), 1); assert.equal(P.heldKchars('a'.repeat(1001)), 2); assert.equal(P.heldKchars('字'.repeat(501)), 2)
  assert.equal(P.heldReadingSeconds('你好'), 10); assert.equal(P.heldReadingSeconds('字'.repeat(300)), 180)
  const bad = (b: object, unit: 'second' | 'kchar', re: RegExp) => assert.throws(() => P.parseAudioRequest({ model: 'm', prompt: 'x', ...b }, unit), re)
  bad({}, 'kchar', /voice_id/); bad({ voice_id: 1 }, 'kchar', /voice_id/); bad({ voice_id: '1', audio_urls: ['https://a'] }, 'kchar', /不支持/)
  bad({}, 'second', /scenario/); bad({ scenario: 'text-reading' }, 'second', /voice_id/)
  bad({ scenario: 'text-reading', voice_id: '1', prompt: '字'.repeat(301) }, 'second', /300/)
  bad({ scenario: 'text-reading', voice_id: '1', video_urls: ['https://a/v.mp4'] }, 'second', /不支持参考/)
  bad({ scenario: 'omni-dubbing', image_urls: ['https://a/i.png'], audio_urls: ['https://a/a.mp3'] }, 'second', /参考图/)
  bad({ scenario: 'omni-dubbing', video_urls: ['https://a', 'https://b'] }, 'second', /video_urls/); bad({ scenario: 'omni-dubbing', audio_urls: ['file:///etc/passwd'] }, 'second', /audio_urls/)
  bad({ scenario: 'omni-dubbing', prompt: 'x'.repeat(10001) }, 'second', /prompt/)
  assert.deepEqual([P.parseAudioRequest({ model: 'm', prompt: 'x', scenario: 'omni-dubbing', video_urls: ['https://a/v.mp4'] }, 'second')].map(p => [p.variant, p.units]), [['有参考', 360]])
  assert.equal(P.readAudioTask({ data: { status: 'completed', usage: { output_audio_duration: 13.06, billing_seconds: 14 } } }, 'second')!.units, 14)
  assert.equal(P.readAudioTask({ data: { status: 'completed', usage: { output_audio_duration: 13.06 } } }, 'second')!.units, 14)
  assert.equal(P.readAudioTask({ data: { status: 'completed' } }, 'kchar')!.units, null); assert.equal(P.readAudioTask({ data: { status: 'constructor' } }, 'second'), null)

  // ── 价目表导入 ──
  const row = (n: number, ...cells: string[]) => ({ row: n, cells })
  const { rows: tokens, unitRows } = parseSheet([row(1, '模型', '输入价格', '输出价格', '缓存读取价格', '缓存写入价格'), row(2, '一、音频（元/秒）'), row(3, '模型', '名称', '价格'), row(4, GEN, 'Seed Audio 1.5', '0.013'), row(5, '模型', '名称', '价格（有参考）'), row(6, GEN, 'Seed Audio 1.5', '0.077'), row(7, '二、音频（元/千字符）'), row(8, '模型', '名称', '价格'), row(9, TTS, 'Seed TTS 3.0', '0.1155')])
  assert.equal(tokens.length, 0)
  assert.deepEqual(unitRows.map(u => [u.modelId, u.kind, u.unit, u.prices]), [[GEN, 'audio', 'second', { 标准: '0.013000', 有参考: '0.077000' }], [TTS, 'audio', 'kchar', { 标准: '0.115500' }]])

  E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55446, ca: cert, allowLoopback: true })
  const [admin] = await db.insert(S.users).values({ email: 'audio-' + suffix + '@test.local', role: 'admin' }).returning()
  const [other] = await db.insert(S.users).values({ email: 'audio2-' + suffix + '@test.local' }).returning()
  const g = generateKey(), g2 = generateKey()
  await db.insert(S.apiKeys).values([{ userId: admin.id, name: 'a', keyHash: g.hash, productGroup: 'unassigned' }, { userId: other.id, name: 'b', keyHash: g2.hash, productGroup: 'unassigned' }])
  const ids: string[] = []
  try {
    const cfg = { provider: 'fixture-audio', origin: 'https://audio.fixture.test', credentialRef: 'YUNMENG_ROUTE_KEY_AUDIO', authStyle: 'bearer' as const }
    for (const [u, up, costs] of [[unitRows[0], 'seed-audio-1.5', { 标准: '0.009167', 有参考: '0.055' }], [unitRows[1], 'seed-tts-3.0', { 标准: '0.0825' }]] as const) {
      const [r] = await db.insert(S.unitModels).values({ modelId: u.modelId, displayName: u.name, kind: u.kind, unit: u.unit, prices: u.prices, actorId: admin.id }).returning(); ids.push(r.id)
      const c = await U.configureUnitModel({ id: r.id, version: 1, costs, upstream: { ...cfg, upstreamModel: up }, actorId: admin.id })
      await U.setUnitStatus({ id: r.id, version: c.version, live: true, actorId: admin.id })
    }
    const req = (method: string, path: string, body?: unknown, k = g.plaintext) => new Request('http://localhost' + path, { method, headers: { Authorization: 'Bearer ' + k, 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.' + (1 + Math.floor(Math.random() * 200)) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const create = (body: unknown) => A.createAudio(req('POST', '/v1/audio/generations', body))
    const query = async (id: string, k?: string) => A.retrieveAudio(req('GET', '/v1/audio/tasks/' + id, undefined, k), id)
    const get = (id: string, k?: string) => A.downloadAudio(req('GET', '/v1/audio/tasks/' + id + '/content', undefined, k), id)
    const submit = async (body: unknown) => { const r = await create(body); assert.equal(r.status, 202, await r.clone().text()); return { id: (await r.json() as { id: string }).id, up: 'task_UP' + seq, rid: r.headers.get('x-request-id')! } }
    const bal = () => getBalanceMicroCny(admin.id), tts = { model: TTS, voice_id: '695', prompt: '你好' }

    assert.equal((await create(tts)).status, 402)
    await appendLedger({ userId: admin.id, deltaMicroCny: 100_000_000, type: 'adjustment', note: 'fixture' })

    // ── TTS：按千字符；多扣的退回；幂等键与上游模型名 ──
    let b = await bal(), j = await submit({ ...tts, prompt: '字'.repeat(900) })
    assert.equal(seen.at(-1)!.body.model, 'seed-tts-3.0'); assert.equal(seen.at(-1)!.idem, j.rid); assert.ok(!('scenario' in seen.at(-1)!.body))
    assert.equal(b - await bal(), 231_000) // 汉字按 2 个字符预扣 2 档
    assert.equal((await get(j.id)).status, 409)
    assert.equal((await (await query(j.id)).json() as { status: string }).status, 'queued')
    jobs.set(j.up, { status: 'completed', usage: { prompt_characters: 900, billable_thousand_characters: 1 } })
    const done = await (await query(j.id)).json() as { status: string }
    assert.equal(done.status, 'completed'); assert.ok(!JSON.stringify(done).includes('task_UP')); assert.equal(b - await bal(), 115_500)
    let c = (await U.findCharge(j.rid))!; assert.equal(c.costMicroCny, 82_500); assert.deepEqual(c.upstreamUsage, { prompt_characters: 900, billable_thousand_characters: 1 })
    await query(j.id); assert.equal(b - await bal(), 115_500, '重复查询不重复结算')
    // 下载：后台存好后不再向上游取
    for (let i = 0; i < 50 && contentGets === 0; i++) await new Promise(r => setTimeout(r, 20))
    await new Promise(r => setTimeout(r, 100))
    const had = contentGets, d = await get(j.id)
    assert.equal(d.status, 200); assert.equal(d.headers.get('content-type'), 'audio/mpeg'); assert.deepEqual(Buffer.from(await d.arrayBuffer()), MP3); assert.equal(contentGets, had); assert.equal(had, 1)
    // 越权；视频接口查不到音频任务，反之亦然
    assert.equal((await query(j.id, g2.plaintext)).status, 404); assert.equal((await get(j.id, g2.plaintext)).status, 404)
    assert.equal((await query('audio_' + 'a'.repeat(32))).status, 404); assert.equal((await query('../x')).status, 404)

    // ── 音频生成：带参考视频 5 秒（泽西文档例子），价格、成本都按秒 ──
    b = await bal(); j = await submit({ model: GEN, scenario: 'omni-dubbing', prompt: '配音', video_urls: ['https://a.test/v.mp4'] })
    assert.equal(b - await bal(), 27_720_000)
    jobs.set(j.up, { status: 'completed', usage: { output_audio_duration: 4.048969, billing_seconds: 5 } }); await query(j.id)
    assert.equal(b - await bal(), 385_000); c = (await U.findCharge(j.rid))!; assert.equal(c.variant, '有参考'); assert.equal(c.costMicroCny, 275_000)
    // 实际超过预扣时最多收预扣
    b = await bal(); j = await submit({ model: GEN, scenario: 'text-reading', voice_id: '695', prompt: '你好' })
    jobs.set(j.up, { status: 'completed', usage: { billing_seconds: 12 } }); await query(j.id); assert.equal(b - await bal(), 130_000)

    // ── 失败退款；上游欠费不结算；读不出用量转核对 ──
    b = await bal(); j = await submit(tts); jobs.set(j.up, { status: 'failed', error: { message: 'bad sk-abcdefghijklmnop' } })
    const f = await (await query(j.id)).json() as { status: string; error: { message: string } }
    assert.equal(f.status, 'failed'); assert.ok(!f.error.message.includes('abcdefgh')); assert.equal(await bal(), b)
    j = await submit(tts); jobs.set(j.up, { status: 'completed', billing_status: 'insufficient_quota', usage: { billable_thousand_characters: 1 } })
    assert.equal((await (await query(j.id)).json() as { status: string }).status, 'in_progress'); assert.equal((await U.findCharge(j.rid))!.status, 'pending')
    jobs.set(j.up, { status: 'completed', usage: {} })
    assert.equal((await (await query(j.id)).json() as { status: string }).status, 'in_progress'); assert.equal((await U.findCharge(j.rid))!.status, 'review')
    await U.refundUnits(j.rid, '测试'); assert.equal(await bal(), b)

    // ── 创建：参数错误不扣费不外发；上游拒绝退款；上游异常转核对；连不上退款 ──
    const n = seen.length
    assert.equal((await create({ ...tts, speed: 2 })).status, 400); assert.equal(seen.length, n)
    assert.equal((await create({ ...tts, model: 'nope' })).status, 404)
    mode = 'reject'; const rej = await create(tts); assert.equal(rej.status, 400); assert.match(await rej.text(), /voice_id not found/); assert.equal(await bal(), b)
    mode = 'crash'; const cr = await create(tts); assert.equal(cr.status, 503); assert.equal((await U.findCharge(cr.headers.get('x-request-id')!))!.status, 'review')
    await U.refundUnits(cr.headers.get('x-request-id')!, '测试'); mode = 'ok'
    E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55999, ca: cert, allowLoopback: true })
    assert.equal((await create(tts)).status, 503); assert.equal(await bal(), b, '没发出去就退款')
    E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55446, ca: cert, allowLoopback: true })

    // ── 补查：视频补查不碰音频，音频补查能结算；超时转核对 ──
    j = await submit(tts); const late = await submit(tts)
    jobs.set(j.up, { status: 'completed', usage: { billable_thousand_characters: 1 } })
    await db.update(S.unitCharges).set({ updatedAt: new Date(Date.now() - 60_000) }).where(inArray(S.unitCharges.requestId, [j.rid, late.rid]))
    await db.update(S.unitCharges).set({ createdAt: new Date(Date.now() - 25 * 3600_000) }).where(eq(S.unitCharges.requestId, late.rid))
    await V.reconcileVideoJobs(50)
    assert.equal((await U.findCharge(j.rid))!.status, 'pending'); assert.equal((await U.findCharge(late.rid))!.status, 'pending')
    await A.reconcileAudioJobs(50)
    assert.equal((await U.findCharge(j.rid))!.status, 'settled'); assert.equal((await U.findCharge(late.rid))!.status, 'review')

    // ── 高级会员：按导入的会员价收 ──
    const oldRef = process.env.YUNMENG_REFERRAL; process.env.YUNMENG_REFERRAL = 'on'
    await db.update(S.users).set({ priceTier: 'agent' }).where(eq(S.users.id, admin.id))
    const [ttsRow] = await db.select().from(S.unitModels).where(eq(S.unitModels.modelId, TTS)), [variant, standard] = Object.entries(ttsRow.prices)[0]
    await db.insert(S.memberPrices).values({ modelId: TTS, variant, standard, agent: '0.099', standardBps: 1000, agentBps: 2000, actorId: admin.id })
    try { b = await bal(); await submit(tts); assert.equal(b - await bal(), 99_000) } finally { await db.delete(S.memberPrices).where(eq(S.memberPrices.modelId, TTS)); if (oldRef === undefined) delete process.env.YUNMENG_REFERRAL; else process.env.YUNMENG_REFERRAL = oldRef }
    assert.ok((await U.liveUnitModels()).some(m => m.id === TTS))
    console.log('音频：参数、预扣、按秒/按千字符结算、退款、核对、越权、下载保存、补查、导入、代理价 通过')
  } finally {
    E.setEgressTestHooks(null)
    const users = [admin.id, other.id]
    await db.delete(S.unitCharges).where(inArray(S.unitCharges.userId, users)); if (ids.length) await db.delete(S.unitModels).where(inArray(S.unitModels.id, ids))
    await db.delete(S.creditLedger).where(inArray(S.creditLedger.userId, users)); await db.delete(S.apiKeys).where(inArray(S.apiKeys.userId, users)); await db.delete(S.users).where(inArray(S.users.id, users))
  }
}
main().then(() => 0, e => { console.error(e); return 1 }).then(code => { rmSync(mediaDir, { recursive: true, force: true }); process.exit(code) })
