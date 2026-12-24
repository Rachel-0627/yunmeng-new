/**
 * 3D 生图网关：POST /v1/images/generations（OpenAI 格式），按张计费。
 *
 * 顺序：IP 限流 → Key 鉴权 → Key 限流 → 有界读取 → 参数白名单 → 在售模型与规格 → 预扣 n 张
 *      → 上游（服务端出口授权 + 凭据引用）→ 按实际返回张数结算、少出退差 → 交付。
 * 上游明确拒绝（4xx/429/503）全额退款；超时、断线、响应无法解析转人工核对（扣款保留，不自动退）。
 */
import { randomUUID } from 'node:crypto'
import { extractKey, hashKey } from '../keys'
import { findActiveKeyByHash, touchKeyUsed, isUnpickedLegacyKey, LEGACY_KEY_MESSAGE } from '../db/queries/keys'
import { checkRate } from '../rate-limit'
import { logger } from '../logger'
import { clientIp } from './client-ip'
import { readCredential } from './credentials'
import { egressFetch } from './egress'
import { pendingTaskId, pollImageTask } from './image-task'
import { rewriteImageUrls } from './image-link'
import { storeImages } from './image-file'
import { liveGatewayEnabled } from './route-types'
import { gatewayError, readBody, upstreamMessage } from './gateway'
import { NO_USAGE_STATUSES } from './budget'
import { RequestFault } from './nonstream-request'
import { liveUnitModel, holdUnits, settleUnits, refundUnits, reviewUnits, unitRouteConfig, recordUnitUsage } from '../billing/unit'

const MAX_REQUEST_BYTES = 256 * 1024
const MAX_RESPONSE_BYTES = 96 * 1024 * 1024
const TIMEOUT_MS = 10 * 60 * 1000
const MAX_IMAGES = 10
const num = (name: string, fallback: number) => { const v = Number(process.env[name]); return Number.isSafeInteger(v) && v > 0 ? v : fallback }
const STRING_FIELDS = ['size', 'quality', 'response_format', 'output_format', 'background', 'style', 'moderation', 'user'] as const

export type ParsedImage = { model: string; n: number; payload: Record<string, unknown> }
export function parseImageRequest(body: unknown): ParsedImage {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestFault('请求体必须是 JSON 对象')
  const b = body as Record<string, unknown>
  if (typeof b.model !== 'string' || !b.model || b.model.length > 128) throw new RequestFault('缺少 model')
  if (typeof b.prompt !== 'string' || !b.prompt.trim() || b.prompt.length > 32000) throw new RequestFault('prompt 必须是 1–32000 字的文本')
  if (b.stream === true) throw new RequestFault('生图暂不支持流式')
  const n = b.n === undefined || b.n === null ? 1 : b.n
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_IMAGES) throw new RequestFault('n 必须是 1–' + MAX_IMAGES + ' 的整数')
  const payload: Record<string, unknown> = { prompt: b.prompt, n }
  for (const f of STRING_FIELDS) {
    if (b[f] === undefined || b[f] === null) continue
    if (typeof b[f] !== 'string' || (b[f] as string).length > 64) throw new RequestFault(f + ' 无效')
    payload[f] = b[f]
  }
  if (b.output_compression !== undefined) {
    if (typeof b.output_compression !== 'number' || !Number.isInteger(b.output_compression) || b.output_compression < 0 || b.output_compression > 100) throw new RequestFault('output_compression 无效')
    payload.output_compression = b.output_compression
  }
  return { model: b.model, n, payload }
}
/** 规格：只有一个价格时直接使用；多规格时按 size / quality 精确匹配价目表中的列名。 */
export function pickVariant(prices: Record<string, string>, payload: Record<string, unknown>) {
  const keys = Object.keys(prices)
  if (keys.length === 1) return keys[0]
  for (const f of ['size', 'quality']) { const v = payload[f]; if (typeof v === 'string' && prices[v] !== undefined) return v }
  throw new RequestFault('请通过 size 或 quality 指定规格，可选：' + keys.join('、'))
}

/** 按次接口共用：IP 限流 → Key 鉴权（错误 Key 按 IP 限流）→ Key 限流 → 真实开关。 */
export async function authUnitRequest(req: Request): Promise<Response | NonNullable<Awaited<ReturnType<typeof findActiveKeyByHash>>>> {
  const kind = 'chat' as const
  const ip = clientIp(req.headers)
  try { if (!(await checkRate('gw-ip:' + ip, num('YUNMENG_IP_RPM', 600), 60)).ok) return gatewayError(kind, 429, '请求过于频繁', { 'Retry-After': '30' }) } catch { return gatewayError(kind, 503, '限流服务暂不可用') }
  const plaintext = extractKey(req.headers)
  let found: Awaited<ReturnType<typeof findActiveKeyByHash>> = null
  if (plaintext && plaintext.length <= 256) { try { found = await findActiveKeyByHash(hashKey(plaintext)) } catch { return gatewayError(kind, 503, '鉴权暂不可用') } }
  if (!found) {
    try { if (!(await checkRate('gw-badkey:' + ip, 30, 600)).ok) return gatewayError(kind, 429, '无效密钥尝试过多，请稍后再试', { 'Retry-After': '600' }) } catch { return gatewayError(kind, 503, '限流服务暂不可用') }
    if (plaintext && plaintext.length <= 256 && await isUnpickedLegacyKey(hashKey(plaintext)).catch(() => false)) return gatewayError(kind, 403, LEGACY_KEY_MESSAGE)
    return gatewayError(kind, 401, '无效或已禁用的 API Key')
  }
  const { key } = found
  try { if (!(await checkRate('gw-key:' + key.id, num('YUNMENG_KEY_RPM', 120), 60)).ok) return gatewayError(kind, 429, '请求过于频繁', { 'Retry-After': '10' }) } catch { return gatewayError(kind, 503, '限流服务暂不可用') }
  if (!liveGatewayEnabled()) return gatewayError(kind, 503, '服务暂未开放', { 'Retry-After': '60' })
  return found
}

export async function handleImages(req: Request): Promise<Response> {
  const kind = 'chat' as const
  if (req.method !== 'POST') return gatewayError(kind, 405, '仅支持 POST')
  const auth = await authUnitRequest(req); if (auth instanceof Response) return auth
  const { key, user } = auth

  let parsed: ParsedImage, variant: string
  let model: NonNullable<Awaited<ReturnType<typeof liveUnitModel>>>
  try {
    const raw = await readBody(req.body, MAX_REQUEST_BYTES)
    parsed = parseImageRequest(raw.value)
    const m = await liveUnitModel(parsed.model, 'image')
    if (!m || !m.upstream) return gatewayError(kind, 404, '模型 ' + parsed.model.slice(0, 80) + ' 不存在或未开放')
    model = m
    variant = pickVariant(m.prices, parsed.payload)
  } catch (e) { return e instanceof RequestFault ? gatewayError(kind, 400, e.message) : gatewayError(kind, 503, '服务暂不可用') }

  const requestId = randomUUID(), idHeader = { 'x-request-id': requestId }
  try { await holdUnits({ requestId, userId: user.id, keyId: key.id, modelId: model.modelId, version: model.version, variant, units: parsed.n }) } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    if (/余额不足/.test(msg)) return gatewayError(kind, 402, '可用余额不足，请充值后再试', idHeader)
    if (/下架|变化|未定价/.test(msg)) return gatewayError(kind, 409, '模型价格刚刚更新，请重试', idHeader)
    return gatewayError(kind, 503, '计费服务暂不可用', idHeader)
  }
  const review = async (reason: string) => {
    try { await reviewUnits(requestId, reason) } catch { /* 保持待结算，扣款保留 */ }
    return gatewayError(kind, 503, '上游结果待核对，费用将在核对后结算或退回，请勿自动重试', idHeader)
  }
  const upstream = model.upstream!
  const route = unitRouteConfig(upstream)
  const started = Date.now(), signal = AbortSignal.timeout(TIMEOUT_MS)
  let res: Response, credential: string
  try {
    credential = await readCredential(upstream.credentialRef)
    res = await egressFetch(route, { method: 'POST', path: '/v1/images/generations', body: JSON.stringify({ ...parsed.payload, model: upstream.upstreamModel }), signal, credential })
  } catch (e) {
    logger.error('生图上游请求失败', { requestId, detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown' })
    return review('上游请求失败')
  }
  if (!res.ok) {
    const status = res.status, message = await upstreamMessage(res)
    if (!NO_USAGE_STATUSES.has(status)) { logger.error('生图上游异常状态', { requestId, status }); return review('上游状态 ' + status) }
    try { await refundUnits(requestId, '上游拒绝 ' + status) } catch { return review('退款失败') }
    if (status === 401 || status === 403) { logger.error('生图上游鉴权失败', { requestId, status }); return gatewayError(kind, 503, '上游渠道暂不可用', { ...idHeader, 'Retry-After': '30' }) }
    if (status === 429 || status === 503 || status === 529) return gatewayError(kind, status === 429 ? 429 : 503, message || '上游繁忙，请稍后重试', { ...idHeader, 'Retry-After': res.headers.get('retry-after') ?? '10' })
    return gatewayError(kind, status, message || '上游拒绝了请求', idHeader)
  }
  try {
    if (!res.headers.get('content-type')?.includes('application/json')) throw new Error('上游响应不是 JSON')
    let body = (await readBody(res.body, MAX_RESPONSE_BYTES)).value as { data?: unknown; usage?: unknown }
    // 异步上游（202 + task_id）：轮询到出图再结算，见 image-task.ts
    const taskId = pendingTaskId(body)
    if (taskId) body = await pollImageTask(async (path, ms) => egressFetch(route, { method: 'GET', path, signal: AbortSignal.timeout(ms), credential }), taskId, started + TIMEOUT_MS)
    if (!body || typeof body !== 'object' || !Array.isArray(body.data)) throw new Error('上游响应缺少 data')
    const count = body.data.length
    if (count > parsed.n) throw new Error('上游返回张数超过请求')
    // 图片链接改成本站地址，不暴露上游（见 image-link.ts）
    const { data, foreign } = rewriteImageUrls(body.data, upstream.origin, model.modelId, process.env.APP_URL ?? '')
    if (foreign) logger.error('生图链接非上游同源，未改写', { requestId, foreign })
    // 先结算后交付：少出的张数立即退差，0 张全额退款。
    await settleUnits(requestId, count)
    try { await recordUnitUsage(requestId, body.usage) } catch { /* 仅用于成本核对 */ }
    try { await touchKeyUsed(key.id) } catch { /* 已结算 */ }
    try { await storeImages(data) } catch (e) { logger.error('生图保存异常', { requestId, detail: e instanceof Error ? e.message.slice(0, 160) : 'unknown' }) }
    return Response.json({ ...body, data, model: parsed.model }, { headers: { 'Cache-Control': 'no-store', ...idHeader } })
  } catch (e) {
    logger.error('生图结算失败', { requestId, detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown' })
    return review('响应无法计量')
  }
}
