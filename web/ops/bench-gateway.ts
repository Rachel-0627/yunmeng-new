/**
 * 本机网关基准（不连外网，不产生真实费用）：本机 HTTPS 假上游 + 真实 PostgreSQL 账本，
 * 测量鉴权、限流、预占、派发认领、结算整条链路在并发下的吞吐与延迟。
 *   tsx --conditions=react-server ops/bench-gateway.ts [--users=20] [--concurrency=64] [--requests=2000] [--stream]
 */
import { randomUUID, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:https'

const arg = (n: string, d: string) => process.argv.find(a => a.startsWith('--' + n + '='))?.split('=')[1] ?? d
const USERS = Number(arg('users', '20')), CONC = Number(arg('concurrency', '64')), TOTAL = Number(arg('requests', '2000')), STREAM = process.argv.includes('--stream')
const KEY = 'sk-bench-' + randomBytes(6).toString('hex')
process.env.YUNMENG_ROUTE_KEY_BENCH = KEY
process.env.YUNMENG_EGRESS_ALLOWLIST = JSON.stringify([{ provider: 'bench', origin: 'https://bench.fixture.test', protocol: 'openai', authStyle: 'bearer' }])
process.env.YUNMENG_LIVE_GATEWAY = 'on'; process.env.YUNMENG_PUBLIC_GATEWAY = 'on'; process.env.YUNMENG_KEY_RPM = '100000'; process.env.YUNMENG_IP_RPM = '1000000'
const dir = mkdtempSync(join(tmpdir(), 'yunmeng-tls-'))
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=bench.fixture.test', '-addext', 'subjectAltName=DNS:bench.fixture.test', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' })
const cert = readFileSync(join(dir, 'c.pem'), 'utf8'), key = readFileSync(join(dir, 'k.pem'), 'utf8'); rmSync(dir, { recursive: true, force: true })
const MODEL = 'gpt-bench-' + randomUUID().slice(0, 6)
const usage = { prompt_tokens: 50, completion_tokens: 5 }
const upstream = createServer({ key, cert, keepAlive: true }, async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(Buffer.from(c))
  if (req.method === 'GET') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: [{ id: MODEL }] })); return }
  const b = JSON.parse(Buffer.concat(chunks).toString())
  if (!b.stream) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ id: 'x', object: 'chat.completion', model: MODEL, choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage })); return }
  res.setHeader('Content-Type', 'text/event-stream')
  for (const d of [{ choices: [{ index: 0, delta: { content: 'ok' } }] }, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }, { choices: [], usage }]) res.write('data: ' + JSON.stringify({ id: 'x', object: 'chat.completion.chunk', model: MODEL, ...d }) + '\n\n')
  res.end('data: [DONE]\n\n')
})
async function main() {
  const { db } = await import('../lib/db')
  const { eq, inArray } = await import('drizzle-orm')
  const S = await import('../lib/db/schema')
  const E = await import('../lib/gateway/egress')
  const { saveCnyDraft } = await import('../lib/pricing/cny-store')
  const { saveRoute } = await import('../lib/gateway/route-store')
  const { runLiveCheck, approveLiveRoute } = await import('../lib/gateway/live-check')
  const { handleGateway } = await import('../lib/gateway/gateway')
  const { appendLedger } = await import('../lib/credits')
  const { generateKey } = await import('../lib/keys')
  await new Promise<void>(r => upstream.listen(55445, '127.0.0.1', r))
  E.setEgressTestHooks({ resolve: async () => ['127.0.0.1'], port: 55445, ca: cert, allowLoopback: true })
  const group = 'bench-' + MODEL.slice(-6)
  const [admin] = await db.insert(S.users).values({ email: group + '@bench.local', role: 'admin' }).returning()
  const [model] = await db.insert(S.models).values({ modelId: MODEL, upstreamId: MODEL, displayName: MODEL, productGroup: 'unassigned', listInput: 0, listOutput: 0, listCacheRead: 0, listCacheWrite: 0, upstreamCny: {} }).returning()
  const userIds: string[] = [admin.id]
  try {
    await saveCnyDraft({ modelRowId: model.id, expectedVersion: 0, prices: { input: '10', output: '40', cacheRead: null, cacheWrite: null }, maxPromptTokens: 100000, changedBy: admin.id })
    await db.insert(S.productGroupSettings).values({ groupId: group, ratio: 1, status: 'pending', protocol: 'openai' })
    const config = { mode: 'real' as const, provider: 'bench', origin: 'https://bench.fixture.test', upstreamGroup: 'default', upstreamModel: MODEL, channelId: 1, protocol: 'openai' as const, authStyle: 'bearer' as const, credentialRef: 'YUNMENG_ROUTE_KEY_BENCH', costs: { input: '5', output: '20', cacheRead: null, cacheWrite: null }, evidence: 'bench costs' }
    const binding = await saveRoute({ modelRowId: model.id, productGroup: group, expectedRevision: 0, expectedPriceVersion: 1, config, actorId: admin.id })
    const { check } = await runLiveCheck({ modelRowId: model.id, productGroup: group, expectedVersion: 1, config, actorId: admin.id })
    await approveLiveRoute({ id: binding.id, revision: binding.revision, checkId: check.id, actorId: admin.id })
    const keys: string[] = []
    for (let i = 0; i < USERS; i++) {
      const [u] = await db.insert(S.users).values({ email: group + '-' + i + '@bench.local' }).returning(); userIds.push(u.id)
      await appendLedger({ userId: u.id, deltaMicroCny: 1_000_000_000, type: 'adjustment' })
      const g = generateKey(); await db.insert(S.apiKeys).values({ userId: u.id, name: 'b', keyHash: g.hash, productGroup: group }); keys.push(g.plaintext)
    }
    const status = new Map<number, number>(), lat: number[] = []
    let next = 0; const t0 = Date.now()
    await Promise.all(Array.from({ length: CONC }, async (_, w) => {
      while (true) {
        const i = next++; if (i >= TOTAL) return
        const s = performance.now()
        const res = await handleGateway(new Request('http://gw/v1', { method: 'POST', headers: { Authorization: 'Bearer ' + keys[(i + w) % keys.length], 'Content-Type': 'application/json' }, body: JSON.stringify({ model: MODEL, messages: [{ role: 'user', content: 'hi ' + i }], max_tokens: 16, stream: STREAM }) }), 'chat')
        await res.text(); lat.push(performance.now() - s); status.set(res.status, (status.get(res.status) ?? 0) + 1)
      }
    }))
    const secs = (Date.now() - t0) / 1000; lat.sort((a, b) => a - b)
    const p = (q: number) => Math.round(lat[Math.min(lat.length - 1, Math.floor(lat.length * q))])
    const settled = await db.select({ n: S.requestBudgets.status }).from(S.requestBudgets).where(inArray(S.requestBudgets.userId, userIds))
    console.log(JSON.stringify({ users: USERS, concurrency: CONC, requests: TOTAL, stream: STREAM, seconds: +secs.toFixed(1), rps: +(TOTAL / secs).toFixed(0), status: Object.fromEntries(status), latencyMs: { p50: p(0.5), p95: p(0.95), p99: p(0.99) }, budgets: settled.reduce((m, r) => ({ ...m, [r.n]: ((m as Record<string, number>)[r.n] ?? 0) + 1 }), {}) }, null, 2))
  } finally {
    await db.delete(S.requestBudgets).where(inArray(S.requestBudgets.userId, userIds)); await db.delete(S.usageCharges).where(inArray(S.usageCharges.userId, userIds)); await db.delete(S.usageDaily).where(inArray(S.usageDaily.userId, userIds)); await db.delete(S.creditLedger).where(inArray(S.creditLedger.userId, userIds)); await db.delete(S.apiKeys).where(inArray(S.apiKeys.userId, userIds))
    const bs = await db.select().from(S.modelRoutes).where(eq(S.modelRoutes.modelRowId, model.id)); if (bs.length) await db.delete(S.modelRouteHistory).where(inArray(S.modelRouteHistory.bindingId, bs.map(b => b.id)))
    await db.delete(S.modelRoutes).where(eq(S.modelRoutes.modelRowId, model.id)); await db.delete(S.modelPublishChecks).where(eq(S.modelPublishChecks.modelRowId, model.id)); await db.delete(S.modelPriceHistory).where(eq(S.modelPriceHistory.modelRowId, model.id)); await db.delete(S.models).where(eq(S.models.id, model.id))
    await db.delete(S.productGroupSettings).where(eq(S.productGroupSettings.groupId, group)); await db.delete(S.users).where(inArray(S.users.id, userIds))
    E.setEgressTestHooks(null); upstream.close()
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
