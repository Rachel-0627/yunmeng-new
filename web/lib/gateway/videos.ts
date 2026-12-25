/**
 * 3D 生视频网关（OpenAI Videos / Sora 2 格式），按秒（或按条）计费，异步任务。
 *
 *   POST /v1/videos                  创建：预扣「秒数 × 单价」→ 上游创建任务 → 返回任务（id 为本站 ID）
 *   GET  /v1/videos/{id}             查询：转查上游；completed 按实际秒数结算（少出退差），failed 全额退款
 *   GET  /v1/videos/{id}/content     下载：仅已完成并已结算的任务（variant=video|thumbnail|spritesheet）；成片优先用本站保存的（media-store.ts），没有则转发上游
 *
 * 用户不来查询时，由 reconcileVideoJobs()（后台页面打开时、或 ops/poll-video-jobs.ts 定时）补查结算；
 * 超过 24 小时仍未完成或上游查不到的任务转人工核对，扣款保留。
 * 上游任务 ID、凭据与地址不回传；查询只允许下单用户本人。
 */
import { randomUUID } from 'node:crypto'
import { and, eq, isNotNull, lt, notInArray } from 'drizzle-orm'
import { db } from '../db'
import { unitCharges, unitModels, type UnitUpstream } from '../db/schema-unit'
import { touchKeyUsed } from '../db/queries/keys'
import { logger } from '../logger'
import { readCredential } from './credentials'
import { egressFetch } from './egress'
import { gatewayError, readBody, upstreamMessage } from './gateway'
import { NO_USAGE_STATUSES } from './budget'
import { RequestFault } from './nonstream-request'
import { parseVideoRequest, pickVideoVariant, heldSeconds, settledSeconds, secondsRangeError, type ParsedVideo } from './video-request'
import { parseSeedanceRequest, normalizeSeedance, seedanceMediaPath, refLimitError } from './video-seedance'
import { authUnitRequest } from './images'
import { checkRate } from '../rate-limit'
import { clientIp } from './client-ip'
import { openVideoLink } from '../mcp/media-link'
import { openMedia, saveMedia, videoKey } from './media-store'
import { serveMedia } from './media-serve'
import { liveUnitModel, holdUnits, settleUnits, refundUnits, reviewUnits, unitRouteConfig, attachJob, findCharge, recordUnitUsage } from '../billing/unit'

const MAX_REQUEST_BYTES = 24 * 1024 * 1024 // input_reference 可为 base64 图片（上游上限 20MB）
const JOB_TIMEOUT_MS = 24 * 60 * 60 * 1000
const KEEP_WITHIN_MS = 48 * 60 * 60 * 1000 // 只保存两天内创建的任务，再早的上游也没有了
const kind = 'chat' as const
export { parseVideoRequest, pickVideoVariant, type ParsedVideo } from './video-request'
const publicId = (requestId: string) => 'video_' + requestId.replace(/-/g, '')
function requestIdOf(id: string) {
  const m = /^video_([0-9a-f]{32})$/.exec(id)
  if (!m) return null
  const h = m[1]
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
type UpstreamVideo = { id?: unknown; status?: unknown; seconds?: unknown; progress?: unknown; size?: unknown; error?: unknown; created_at?: unknown; completed_at?: unknown; expires_at?: unknown; usage?: unknown }
function present(v: UpstreamVideo, requestId: string, model: string) {
  const err = v.error && typeof v.error === 'object' ? { code: String((v.error as { code?: unknown }).code ?? 'error').slice(0, 64), message: String((v.error as { message?: unknown }).message ?? '').replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***').slice(0, 500) } : null
  return { id: publicId(requestId), object: 'video', model, status: v.status, progress: v.progress ?? null, seconds: v.seconds ?? null, size: v.size ?? null, created_at: v.created_at ?? null, completed_at: v.completed_at ?? null, expires_at: v.expires_at ?? null, error: err }
}
const jobIdOk = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)
/** 上游任务响应统一成 OpenAI Videos 字段（Seedance 的 succeeded→completed、计费秒→seconds）。 */
const normalize = (u: UnitUpstream, raw: unknown): UpstreamVideo => u.apiFormat === 'seedance' ? normalizeSeedance(raw).video : raw as UpstreamVideo
async function upstreamCall(u: UnitUpstream, init: { method: 'GET' | 'POST'; path: string; body?: string; timeoutMs: number }) {
  const credential = await readCredential(u.credentialRef)
  return egressFetch(unitRouteConfig(u), { method: init.method, path: init.path, body: init.body, signal: AbortSignal.timeout(init.timeoutMs), credential })
}

export async function createVideo(req: Request): Promise<Response> {
  const auth = await authUnitRequest(req); if (auth instanceof Response) return auth
  const { key, user } = auth
  let parsed: ParsedVideo, variant: string
  let model: NonNullable<Awaited<ReturnType<typeof liveUnitModel>>>
  try {
    if (!req.headers.get('content-type')?.toLowerCase().includes('application/json')) throw new RequestFault('请使用 JSON 请求体（参考图请用 input_reference.image_url）')
    const body = (await readBody(req.body, MAX_REQUEST_BYTES)).value as Record<string, unknown> | null
    const name = body && typeof body === 'object' && typeof body.model === 'string' ? body.model : ''
    const m = name ? await liveUnitModel(name, 'video') : null
    if (!m || !m.upstream) return gatewayError(kind, 404, '模型 ' + (name.slice(0, 80) || '(未指定)') + ' 不存在或未开放')
    model = m
    parsed = m.upstream.apiFormat === 'seedance' ? parseSeedanceRequest(body) : parseVideoRequest(body)
    variant = pickVideoVariant(m.prices, parsed)
    const range = m.unit === 'second' ? secondsRangeError(parsed.seconds, m.upstream.minSeconds, m.upstream.maxSeconds) : null
    if (range) throw new RequestFault(range)
    const refs = refLimitError(parsed.refCounts, m.upstream.refLimits)
    if (refs) throw new RequestFault(refs)
  } catch (e) { return e instanceof RequestFault ? gatewayError(kind, 400, e.message) : gatewayError(kind, 503, '服务暂不可用') }

  const units = model.unit === 'second' ? heldSeconds(parsed.seconds, variant) : 1
  const requestId = randomUUID(), idHeader = { 'x-request-id': requestId }
  let upstream: UnitUpstream
  try {
    const held = await holdUnits({ requestId, userId: user.id, keyId: key.id, modelId: model.modelId, version: model.version, variant, units })
    upstream = held.upstream!
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    if (/余额不足/.test(msg)) return gatewayError(kind, 402, '可用余额不足，请充值后再试', idHeader)
    if (/下架|变化|未定价/.test(msg)) return gatewayError(kind, 409, '模型价格刚刚更新，请重试', idHeader)
    return gatewayError(kind, 503, '计费服务暂不可用', idHeader)
  }
  const review = async (reason: string) => {
    try { await reviewUnits(requestId, reason) } catch { /* 扣款保留 */ }
    return gatewayError(kind, 503, '上游结果待核对，费用将在核对后结算或退回，请勿自动重试', idHeader)
  }
  let res: Response
  try { res = await upstreamCall(upstream, { method: 'POST', path: '/v1/videos', body: JSON.stringify({ ...parsed.payload, model: upstream.upstreamModel }), timeoutMs: 120_000 }) } catch (e) {
    logger.error('视频上游创建失败', { requestId, detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown' })
    return review('上游创建请求失败')
  }
  if (!res.ok) {
    const status = res.status, message = await upstreamMessage(res)
    if (!NO_USAGE_STATUSES.has(status)) { logger.error('视频上游异常状态', { requestId, status }); return review('上游状态 ' + status) }
    try { await refundUnits(requestId, '上游拒绝 ' + status) } catch { return review('退款失败') }
    if (status === 401 || status === 403) { logger.error('视频上游鉴权失败', { requestId, status }); return gatewayError(kind, 503, '上游渠道暂不可用', { ...idHeader, 'Retry-After': '30' }) }
    if (status === 429 || status === 503 || status === 529) return gatewayError(kind, status === 429 ? 429 : 503, message || '上游繁忙，请稍后重试', { ...idHeader, 'Retry-After': res.headers.get('retry-after') ?? '10' })
    return gatewayError(kind, status, message || '上游拒绝了请求', idHeader)
  }
  try {
    const v = normalize(upstream, (await readBody(res.body, 1024 * 1024)).value)
    if (!v || typeof v !== 'object' || !jobIdOk(v.id)) throw new Error('上游未返回任务 ID')
    await attachJob(requestId, v.id)
    try { await touchKeyUsed(key.id) } catch { /* 已记录 */ }
    const final = await applyStatus(requestId, v)
    return Response.json({ ...present(v, requestId, model.modelId), ...(final ? { status: final } : {}) }, { headers: { 'Cache-Control': 'no-store', ...idHeader } })
  } catch (e) {
    logger.error('视频任务记录失败', { requestId, detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown' })
    return review('上游响应无法识别')
  }
}

/** 根据上游状态结算：completed 按实际秒数（不超过预扣），failed 退款。返回终态或 null。 */
async function applyStatus(requestId: string, v: UpstreamVideo): Promise<string | null> {
  const charge = await findCharge(requestId)
  if (!charge || charge.status !== 'pending') return null
  if (v.status === 'failed') { await refundUnits(requestId, '上游生成失败'); return 'failed' }
  if (v.status !== 'completed') return null
  const [m] = await db.select({ unit: unitModels.unit }).from(unitModels).where(eq(unitModels.modelId, charge.modelId))
  // 按秒：以上游实际时长为准（不超过预扣，有视频参考最少 5 秒）；读不到时长按预扣结算。按条：预扣数量（1）。
  const units = m?.unit === 'second' ? settledSeconds(charge.units, v.seconds, charge.variant) : charge.units
  await settleUnits(requestId, units)
  try { await recordUnitUsage(requestId, v.usage) } catch { /* 仅用于核对 */ }
  return 'completed'
}

/** 完成并结算后在后台把成片存到本站；saveMedia 不抛错，存不下来时下载仍实时向上游取。 */
function keepVideo(charge: Awaited<ReturnType<typeof findCharge>>) {
  if (charge?.status !== 'settled' || !charge.upstreamRoute || !charge.upstreamJobId || Date.now() - charge.createdAt.getTime() > KEEP_WITHIN_MS) return
  void saveMedia(videoKey(charge.requestId), 'video', () => streamVideo(charge, 'video'))
}

async function ownCharge(req: Request, id: string) {
  const auth = await authUnitRequest(req); if (auth instanceof Response) return auth
  const requestId = requestIdOf(id)
  const charge = requestId ? await findCharge(requestId) : null
  if (!charge || charge.userId !== auth.user.id || !charge.upstreamJobId || !charge.upstreamRoute) return gatewayError(kind, 404, '视频任务不存在')
  return charge
}

export async function retrieveVideo(req: Request, id: string): Promise<Response> {
  let charge: Awaited<ReturnType<typeof ownCharge>>
  try { charge = await ownCharge(req, id) } catch { return gatewayError(kind, 503, '服务暂不可用') }
  if (charge instanceof Response) return charge
  try {
    const res = await upstreamCall(charge.upstreamRoute!, { method: 'GET', path: '/v1/videos/' + charge.upstreamJobId, timeoutMs: 30_000 })
    if (!res.ok) { await res.body?.cancel(); return gatewayError(kind, 503, '暂时查询不到任务状态，请稍后再试', { 'Retry-After': '10' }) }
    const v = normalize(charge.upstreamRoute!, (await readBody(res.body, 1024 * 1024)).value)
    const final = await applyStatus(charge.requestId, v)
    const now = await findCharge(charge.requestId)
    keepVideo(now)
    // 已退款的任务对外一律显示 failed；已结算才显示 completed。
    const status = final ?? (now?.status === 'refunded' ? 'failed' : now?.status === 'settled' ? 'completed' : v.status === 'completed' || v.status === 'failed' ? 'in_progress' : v.status)
    return Response.json({ ...present(v, charge.requestId, charge.modelId), status }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    logger.error('视频任务查询失败', { requestId: charge.requestId, detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown' })
    return gatewayError(kind, 503, '暂时查询不到任务状态，请稍后再试', { 'Retry-After': '10' })
  }
}

export async function downloadVideo(req: Request, id: string): Promise<Response> {
  let charge: Awaited<ReturnType<typeof ownCharge>>
  try { charge = await ownCharge(req, id) } catch { return gatewayError(kind, 503, '服务暂不可用') }
  if (charge instanceof Response) return charge
  return deliverVideo(req, charge, new URL(req.url).searchParams.get('variant') ?? 'video')
}

/** 签名链接（见 mcp/media-link.ts）：链接本身就是凭证，只能看这一条视频。浏览器打开直接播放，加 ?download=1 则下载。 */
export async function downloadVideoByLink(req: Request, token: string): Promise<Response> {
  try { if (!(await checkRate('video-file:' + clientIp(req.headers), 120, 60)).ok) return gatewayError(kind, 429, '请求过于频繁', { 'Retry-After': '30' }) } catch { return gatewayError(kind, 503, '限流服务暂不可用') }
  const id = openVideoLink(token), requestId = id && requestIdOf(id)
  if (!requestId) return gatewayError(kind, 404, '视频链接无效或已过期')
  let charge: Awaited<ReturnType<typeof findCharge>>
  try { charge = await findCharge(requestId) } catch { return gatewayError(kind, 503, '服务暂不可用') }
  if (!charge?.upstreamJobId || !charge.upstreamRoute) return gatewayError(kind, 404, '视频链接无效或已过期')
  const res = await deliverVideo(req, charge, 'video')
  const mode = new URL(req.url).searchParams.get('download') === '1' ? 'attachment' : 'inline'
  if (res.ok) res.headers.set('Content-Disposition', mode + '; filename="' + id + '.mp4"')
  return res
}

/** 成片优先用本站保存的文件，没有再实时向上游取。 */
async function deliverVideo(req: Request, charge: NonNullable<Awaited<ReturnType<typeof findCharge>>>, variant: string): Promise<Response> {
  const stored = charge.status === 'settled' && variant === 'video' ? await openMedia(videoKey(charge.requestId)) : null
  return stored ? serveMedia(req, stored) : streamVideo(charge, variant)
}

async function streamVideo(charge: NonNullable<Awaited<ReturnType<typeof findCharge>>>, variant: string): Promise<Response> {
  if (charge.status !== 'settled') return gatewayError(kind, 409, '视频尚未生成完成，请先查询任务状态')
  if (!['video', 'thumbnail', 'spritesheet'].includes(variant)) return gatewayError(kind, 400, 'variant 只能是 video、thumbnail 或 spritesheet')
  if (charge.upstreamRoute!.apiFormat === 'seedance') return downloadSeedance(charge.upstreamRoute!, charge.upstreamJobId!, variant)
  try {
    const res = await upstreamCall(charge.upstreamRoute!, { method: 'GET', path: '/v1/videos/' + charge.upstreamJobId + '/content' + (variant === 'video' ? '' : '?variant=' + variant), timeoutMs: 10 * 60 * 1000 })
    if (!res.ok || !res.body) { await res.body?.cancel(); return gatewayError(kind, res.status === 404 ? 404 : 503, res.status === 404 ? '视频已过期或不存在' : '暂时无法下载，请稍后再试') }
    const type = res.headers.get('content-type') ?? 'application/octet-stream'
    if (!/^(video|image)\/[a-z0-9.+-]+$|^application\/octet-stream$/i.test(type.split(';')[0].trim())) { await res.body.cancel(); return gatewayError(kind, 503, '上游返回的内容类型异常') }
    return new Response(res.body, { headers: { 'Content-Type': type, 'Cache-Control': 'no-store' } })
  } catch { return gatewayError(kind, 503, '暂时无法下载，请稍后再试') }
}

/** Seedance：先查任务拿成片地址（泽西域名），再经出口转发视频流；只提供 video。 */
async function downloadSeedance(u: UnitUpstream, jobId: string, variant: string): Promise<Response> {
  if (variant !== 'video') return gatewayError(kind, 400, '该模型只提供 variant=video')
  try {
    const q = await upstreamCall(u, { method: 'GET', path: '/v1/videos/' + jobId, timeoutMs: 30_000 })
    if (!q.ok) { await q.body?.cancel(); return gatewayError(kind, q.status === 404 ? 404 : 503, q.status === 404 ? '视频已过期或不存在' : '暂时无法下载，请稍后再试') }
    const path = seedanceMediaPath(u.origin, normalizeSeedance((await readBody(q.body, 1024 * 1024)).value).videoUrl)
    if (!path) return gatewayError(kind, 404, '视频已过期或不存在')
    const credential = await readCredential(u.credentialRef)
    const res = await egressFetch(unitRouteConfig(u), { method: 'GET', path, signal: AbortSignal.timeout(10 * 60 * 1000), credential, download: true, headers: { Accept: 'video/*' } })
    if (!res.ok || !res.body) { await res.body?.cancel(); return gatewayError(kind, res.status === 404 || res.status === 410 ? 404 : 503, res.status === 404 || res.status === 410 ? '视频已过期或不存在' : '暂时无法下载，请稍后再试') }
    const type = (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].trim()
    if (!/^video\/[a-z0-9.+-]+$|^application\/octet-stream$/i.test(type)) { await res.body.cancel(); return gatewayError(kind, 503, '上游返回的内容类型异常') }
    return new Response(res.body, { headers: { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
  } catch (e) {
    logger.error('视频下载失败', { detail: e instanceof Error ? e.message.slice(0, 160) : 'unknown' })
    return gatewayError(kind, 503, '暂时无法下载，请稍后再试')
  }
}

/** 补查：用户不查询时由后台定时结算；超过 24 小时未完成转人工核对。 */
export async function reconcileVideoJobs(limit = 50) {
  // 音频任务也有上游任务 ID，由 audio.ts 补查
  const rows = await db.select().from(unitCharges).where(and(notInArray(unitCharges.modelId, db.select({ id: unitModels.modelId }).from(unitModels).where(eq(unitModels.kind, 'audio'))), eq(unitCharges.status, 'pending'), isNotNull(unitCharges.upstreamJobId), lt(unitCharges.updatedAt, new Date(Date.now() - 30_000)))).limit(limit)
  const out = { checked: 0, settled: 0, refunded: 0, review: 0 }
  for (const c of rows) {
    out.checked++
    try {
      const res = await upstreamCall(c.upstreamRoute!, { method: 'GET', path: '/v1/videos/' + c.upstreamJobId, timeoutMs: 30_000 })
      if (res.ok) {
        const final = await applyStatus(c.requestId, normalize(c.upstreamRoute!, (await readBody(res.body, 1024 * 1024)).value))
        if (final === 'completed') { out.settled++; keepVideo(await findCharge(c.requestId)); continue }
        if (final === 'failed') { out.refunded++; continue }
      } else await res.body?.cancel()
    } catch (e) { logger.error('视频补查失败', { requestId: c.requestId, detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown' }) }
    if (Date.now() - c.createdAt.getTime() > JOB_TIMEOUT_MS) { await reviewUnits(c.requestId, '超过 24 小时未完成'); out.review++ }
    else await db.update(unitCharges).set({ updatedAt: new Date() }).where(eq(unitCharges.requestId, c.requestId))
  }
  return out
}
