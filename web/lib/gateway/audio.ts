/**
 * 音频网关：异步任务，按秒（音频生成）或按千字符（语音合成）计费。解析与计费规则见 audio-request.ts。
 *
 *   POST /v1/audio/generations           创建：按上限预扣 → 上游创建任务 → 202 返回任务（id 为本站 ID）
 *   GET  /v1/audio/tasks/{id}            查询：completed 按上游计费数量结算、退回多扣的，failed 全额退款
 *   GET  /v1/audio/tasks/{id}/content    下载：仅已结算的任务；优先用本站保存的文件（media-store.ts），没有则转发上游
 *   GET  /v1/audio/file/{token}          签名链接：不用密钥，24 小时有效，支持分段播放（Codex 里的播放器用）
 *
 * 用户不来查询时由 reconcileAudioJobs() 补查（和视频补查一起跑）；超过 24 小时没完成，或完成了却读不出计费数量，转人工核对。
 * 上游任务 ID、凭据与地址不回传；查询只允许下单用户本人。
 */
import { randomUUID } from 'node:crypto'
import { and, eq, isNotNull, lt } from 'drizzle-orm'
import { db } from '../db'
import { unitCharges, unitModels, type UnitUpstream } from '../db/schema-unit'
import { touchKeyUsed } from '../db/queries/keys'
import { logger } from '../logger'
import { readCredential } from './credentials'
import { egressFetch, NotSentError } from './egress'
import { gatewayError, readBody, upstreamMessage } from './gateway'
import { NO_USAGE_STATUSES } from './budget'
import { RequestFault } from './nonstream-request'
import { audioTaskId, isAudioUnit, parseAudioRequest, readAudioTask, type AudioUnit, type ParsedAudio, type UpstreamAudio } from './audio-request'
import { authUnitRequest } from './images'
import { checkRate } from '../rate-limit'
import { clientIp } from './client-ip'
import { openAudioLink } from '../mcp/media-link'
import { audioKey, openMedia, saveMedia } from './media-store'
import { serveMedia } from './media-serve'
import { liveUnitModel, holdUnits, settleUnits, refundUnits, reviewUnits, unitRouteConfig, attachJob, findCharge, recordUnitUsage } from '../billing/unit'

const MAX_BYTES = 1024 * 1024
const JOB_TIMEOUT_MS = 24 * 60 * 60 * 1000
const KEEP_WITHIN_MS = 48 * 60 * 60 * 1000
const kind = 'chat' as const
type Charge = NonNullable<Awaited<ReturnType<typeof findCharge>>>
const NO_STORE = { 'Cache-Control': 'no-store' }
const publicId = (requestId: string) => 'audio_' + requestId.replace(/-/g, '')
const requestIdOf = (id: string) => /^audio_[0-9a-f]{32}$/.test(id) ? id.slice(6).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') : null
const detail = (e: unknown) => e instanceof Error ? e.message.slice(0, 200) : 'unknown'

async function upstreamCall(u: UnitUpstream, init: { method: 'GET' | 'POST'; path: string; body?: string; headers?: Record<string, string>; timeoutMs: number }) {
  const credential = await readCredential(u.credentialRef)
  return egressFetch(unitRouteConfig(u), { method: init.method, path: init.path, body: init.body, headers: init.headers, signal: AbortSignal.timeout(init.timeoutMs), credential })
}
const present = (requestId: string, model: string, status: string, v?: UpstreamAudio) => ({ id: publicId(requestId), object: 'audio.task', model, status, duration: v?.duration ?? null, error: status === 'failed' ? { message: v?.error ?? '生成失败' } : null })

export async function createAudio(req: Request): Promise<Response> {
  const auth = await authUnitRequest(req); if (auth instanceof Response) return auth
  const { key, user } = auth
  let parsed: ParsedAudio
  let model: NonNullable<Awaited<ReturnType<typeof liveUnitModel>>>
  try {
    const body = (await readBody(req.body, MAX_BYTES)).value as Record<string, unknown> | null
    const name = body && typeof body === 'object' && typeof body.model === 'string' ? body.model : ''
    const m = name ? await liveUnitModel(name, 'audio') : null
    if (!m || !m.upstream || !isAudioUnit(m.unit)) return gatewayError(kind, 404, '模型 ' + (name.slice(0, 80) || '(未指定)') + ' 不存在或未开放')
    model = m
    parsed = parseAudioRequest(body, m.unit)
    if (m.prices[parsed.variant] === undefined) throw new RequestFault('该模型暂不支持这种参考素材')
  } catch (e) { return e instanceof RequestFault ? gatewayError(kind, 400, e.message) : gatewayError(kind, 503, '服务暂不可用') }

  const requestId = randomUUID(), idHeader = { 'x-request-id': requestId }
  let upstream: UnitUpstream
  try {
    upstream = (await holdUnits({ requestId, userId: user.id, keyId: key.id, modelId: model.modelId, version: model.version, variant: parsed.variant, units: parsed.units })).upstream!
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    if (/余额不足/.test(msg)) return gatewayError(kind, 402, '可用余额不足：提交时先按最长时长或字数上限预扣，完成后按实际用量结算并退回多扣的部分。请充值后再试', idHeader)
    if (/下架|变化|未定价/.test(msg)) return gatewayError(kind, 409, '模型价格刚刚更新，请重试', idHeader)
    return gatewayError(kind, 503, '计费服务暂不可用', idHeader)
  }
  const review = async (reason: string) => {
    try { await reviewUnits(requestId, reason) } catch { /* 扣款保留 */ }
    return gatewayError(kind, 503, '上游结果待核对，费用将在核对后结算或退回，请勿自动重试', idHeader)
  }
  let res: Response
  try {
    res = await upstreamCall(upstream, { method: 'POST', path: '/v1/audio/generations', headers: { 'Idempotency-Key': requestId }, body: JSON.stringify({ ...parsed.payload, model: upstream.upstreamModel }), timeoutMs: 120_000 })
  } catch (e) {
    logger.error('音频上游创建失败', { requestId, detail: detail(e) })
    if (!(e instanceof NotSentError)) return review('上游创建请求失败')
    try { await refundUnits(requestId, '请求未发出') } catch { return review('退款失败') }
    return gatewayError(kind, 503, '上游暂时连不上，未扣费，请稍后再试', { ...idHeader, 'Retry-After': '10' })
  }
  if (!res.ok) {
    const status = res.status, message = await upstreamMessage(res)
    if (!NO_USAGE_STATUSES.has(status)) { logger.error('音频上游异常状态', { requestId, status }); return review('上游状态 ' + status) }
    try { await refundUnits(requestId, '上游拒绝 ' + status) } catch { return review('退款失败') }
    if (status === 401 || status === 403) { logger.error('音频上游鉴权失败', { requestId, status }); return gatewayError(kind, 503, '上游渠道暂不可用', { ...idHeader, 'Retry-After': '30' }) }
    if (status === 429 || status === 503 || status === 529) return gatewayError(kind, status === 429 ? 429 : 503, message || '上游繁忙，请稍后重试', { ...idHeader, 'Retry-After': res.headers.get('retry-after') ?? '10' })
    return gatewayError(kind, status, message || '上游拒绝了请求', idHeader)
  }
  try {
    const taskId = audioTaskId((await readBody(res.body, MAX_BYTES)).value)
    if (!taskId) throw new Error('上游未返回任务 ID')
    await attachJob(requestId, taskId)
    try { await touchKeyUsed(key.id) } catch { /* 已记录 */ }
    return Response.json(present(requestId, model.modelId, 'queued'), { status: 202, headers: { ...NO_STORE, ...idHeader } })
  } catch (e) {
    logger.error('音频任务记录失败', { requestId, detail: detail(e) })
    return review('上游响应无法识别')
  }
}

/** 向上游查一次并按结果结算；上游查不到或响应不认识时抛错。 */
async function refresh(charge: Charge): Promise<UpstreamAudio> {
  const [m] = await db.select({ unit: unitModels.unit }).from(unitModels).where(eq(unitModels.modelId, charge.modelId))
  const unit: AudioUnit = m?.unit === 'kchar' ? 'kchar' : 'second'
  const res = await upstreamCall(charge.upstreamRoute!, { method: 'GET', path: '/v1/audio/tasks/' + charge.upstreamJobId, timeoutMs: 30_000 })
  if (!res.ok) { await res.body?.cancel(); throw new Error('上游状态 ' + res.status) }
  const v = readAudioTask((await readBody(res.body, MAX_BYTES)).value, unit)
  if (!v) throw new Error('上游任务响应无法识别')
  if (v.unpaid) logger.error('音频上游账户额度不足，成品暂时取不到，请给上游充值', { requestId: charge.requestId })
  if (charge.status !== 'pending') return v
  if (v.status === 'failed') await refundUnits(charge.requestId, '上游生成失败')
  else if (v.status === 'completed' && !v.unpaid) {
    if (v.units === null) { logger.error('音频计费数量读不出', { requestId: charge.requestId }); await reviewUnits(charge.requestId, '上游未返回计费数量'); return v }
    if (v.units > charge.units) logger.error('音频实际用量超过预扣，按预扣收', { requestId: charge.requestId, held: charge.units, actual: v.units })
    await settleUnits(charge.requestId, Math.min(v.units, charge.units))
    try { await recordUnitUsage(charge.requestId, v.usage) } catch { /* 仅用于核对 */ }
  }
  return v
}

/** 结算后在后台把成品存到本站；存不下来时下载仍实时向上游取。 */
function keepAudio(charge: Charge | null) {
  if (charge?.status !== 'settled' || Date.now() - charge.createdAt.getTime() > KEEP_WITHIN_MS) return
  void saveMedia(audioKey(charge.requestId), 'audio', () => streamAudio(charge))
}

async function ownCharge(req: Request, id: string): Promise<Charge | Response> {
  const auth = await authUnitRequest(req); if (auth instanceof Response) return auth
  const requestId = requestIdOf(id)
  const charge = requestId ? await findCharge(requestId) : null
  if (!charge || charge.userId !== auth.user.id || !charge.upstreamJobId || !charge.upstreamRoute) return gatewayError(kind, 404, '音频任务不存在')
  const [m] = await db.select({ kind: unitModels.kind }).from(unitModels).where(eq(unitModels.modelId, charge.modelId))
  return m?.kind === 'audio' ? charge : gatewayError(kind, 404, '音频任务不存在')
}

export async function retrieveAudio(req: Request, id: string): Promise<Response> {
  let charge: Charge | Response
  try { charge = await ownCharge(req, id) } catch { return gatewayError(kind, 503, '服务暂不可用') }
  if (charge instanceof Response) return charge
  try {
    const v = await refresh(charge)
    const now = await findCharge(charge.requestId)
    keepAudio(now)
    // 以账目为准：已退款显示 failed，已结算才显示 completed，其余都还在处理。
    const status = now?.status === 'refunded' ? 'failed' : now?.status === 'settled' ? 'completed' : v.status === 'queued' ? 'queued' : 'in_progress'
    return Response.json(present(charge.requestId, charge.modelId, status, v), { headers: NO_STORE })
  } catch (e) {
    logger.error('音频任务查询失败', { requestId: charge.requestId, detail: detail(e) })
    return gatewayError(kind, 503, '暂时查询不到任务状态，请稍后再试', { 'Retry-After': '10' })
  }
}

export async function downloadAudio(req: Request, id: string): Promise<Response> {
  let charge: Charge | Response
  try { charge = await ownCharge(req, id) } catch { return gatewayError(kind, 503, '服务暂不可用') }
  if (charge instanceof Response) return charge
  return deliverAudio(req, charge)
}

/** 签名链接（见 mcp/media-link.ts）：链接本身就是凭证，只能听这一条。浏览器打开直接播放，加 ?download=1 则下载。 */
export async function downloadAudioByLink(req: Request, token: string): Promise<Response> {
  try { if (!(await checkRate('audio-file:' + clientIp(req.headers), 120, 60)).ok) return gatewayError(kind, 429, '请求过于频繁', { 'Retry-After': '30' }) } catch { return gatewayError(kind, 503, '限流服务暂不可用') }
  const id = openAudioLink(token), requestId = id && requestIdOf(id)
  if (!requestId) return gatewayError(kind, 404, '音频链接无效或已过期')
  let charge: Charge | null
  try { charge = await findCharge(requestId) } catch { return gatewayError(kind, 503, '服务暂不可用') }
  if (!charge?.upstreamJobId || !charge.upstreamRoute) return gatewayError(kind, 404, '音频链接无效或已过期')
  const res = await deliverAudio(req, charge)
  if (res.ok) {
    const mode = new URL(req.url).searchParams.get('download') === '1' ? 'attachment' : 'inline', type = res.headers.get('content-type') ?? ''
    res.headers.set('Content-Disposition', mode + '; filename="' + id + '.' + (/wav/.test(type) ? 'wav' : /ogg/.test(type) ? 'ogg' : 'mp3') + '"')
  }
  return res
}

/** 优先用本站保存的文件，没有再实时向上游取。 */
async function deliverAudio(req: Request, charge: Charge): Promise<Response> {
  if (charge.status !== 'settled') return gatewayError(kind, 409, '音频尚未生成完成，请先查询任务状态')
  const stored = await openMedia(audioKey(charge.requestId))
  return stored ? serveMedia(req, stored) : streamAudio(charge)
}

async function streamAudio(charge: Charge): Promise<Response> {
  try {
    const res = await upstreamCall(charge.upstreamRoute!, { method: 'GET', path: '/v1/audio/tasks/' + charge.upstreamJobId + '/content', headers: { Accept: 'audio/*' }, timeoutMs: 5 * 60 * 1000 })
    if (!res.ok || !res.body) { await res.body?.cancel(); const gone = res.status === 404 || res.status === 410; return gatewayError(kind, gone ? 404 : 503, gone ? '音频已过期或不存在' : '暂时无法下载，请稍后再试') }
    const type = (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].trim()
    if (!/^audio\/[a-z0-9.+-]+$|^application\/octet-stream$/i.test(type)) { await res.body.cancel(); return gatewayError(kind, 503, '上游返回的内容类型异常') }
    return new Response(res.body, { headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...NO_STORE } })
  } catch (e) {
    logger.error('音频下载失败', { requestId: charge.requestId, detail: detail(e) })
    return gatewayError(kind, 503, '暂时无法下载，请稍后再试')
  }
}

/** 补查用户没来查询的任务；超过 24 小时未完成转人工核对。 */
export async function reconcileAudioJobs(limit = 50) {
  const rows = await db.select({ c: unitCharges }).from(unitCharges).innerJoin(unitModels, eq(unitModels.modelId, unitCharges.modelId))
    .where(and(eq(unitModels.kind, 'audio'), eq(unitCharges.status, 'pending'), isNotNull(unitCharges.upstreamJobId), lt(unitCharges.updatedAt, new Date(Date.now() - 30_000)))).limit(limit)
  const out = { checked: 0, settled: 0, refunded: 0, review: 0 }
  for (const { c } of rows) {
    out.checked++
    try { await refresh(c) } catch (e) { logger.error('音频补查失败', { requestId: c.requestId, detail: detail(e) }) }
    const now = await findCharge(c.requestId)
    if (now?.status === 'settled') { out.settled++; keepAudio(now) }
    else if (now?.status === 'refunded') out.refunded++
    else if (now?.status === 'review') out.review++
    else if (Date.now() - c.createdAt.getTime() > JOB_TIMEOUT_MS) { await reviewUnits(c.requestId, '超过 24 小时未完成'); out.review++ }
    else await db.update(unitCharges).set({ updatedAt: new Date() }).where(eq(unitCharges.requestId, c.requestId))
  }
  return out
}
