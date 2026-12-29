/**
 * 3B 公开网关：/v1/chat/completions、/v1/messages、/v1/responses。
 *
 * 顺序：IP 限流 → Key 鉴权（错误 Key 按 IP 单独限流防爆破）→ Key 限流 → 有界读取请求 → 解析白名单
 *      → 显式路由 → 预算预占（输入上界由请求字节推导）→ 原子派发认领 → 上游 → 计量 → 先结算后交付。
 *
 * 失败处理：
 *   - 上游明确拒绝（4xx、429、503/529 过载）：确定未产生用量，释放预占，把错误原因转给客户端；
 *     上游自己的故障（401、403、429、5xx）会把报错说明和上游编号记进日志和数据库；
 *   - 请求确定没发到上游（DNS、连接、TLS 握手失败）：当场释放预占；
 *   - 其它失败（超时、断线、5xx、缺用量），分不清上游是否收费：当场退回、不扣费，平台承担的部分每日封顶，
 *     超出后才冻结估算金额待核对（auto-release.ts）；
 *   - 已有可信用量但结算失败：保留预占，由管理员按实际用量结算；
 *   - 同一密钥同一模型连续失败 5 次（含 503/529），暂停 1 分钟（breaker.ts）。
 *   - 不记录提示词内容；上游密钥与错误细节不回传。
 */
import { randomUUID } from 'node:crypto'
import { extractKey, hashKey } from '../keys'
import { findActiveKeyByHash, touchKeyUsed, isUnpickedLegacyKey, LEGACY_KEY_MESSAGE } from '../db/queries/keys'
import { checkRate } from '../rate-limit'
import { logger } from '../logger'
import { resolveRoute } from './route-store'
import { reserveMockBudget, claimMockDispatch, finishBudget, releaseRejected, releaseNotSent, NO_USAGE_STATUSES } from './budget'
import { recordCnyUsage } from './meter'
import { liveGatewayEnabled, type RouteSnapshot } from './route-types'
import { dispatchUpstream } from './dispatch'
import { readSse, encodeSse, type SseFrame } from './sse'
import { RequestFault } from './nonstream-request'
import { BodyTooLarge, Busy, readLiveBody, type LiveBody } from './large-body'
import { codexRequest, fullReply, noteCompacted, noticeFrame, nudgeSession, reportFull, shouldCompact, takeNotice, withoutNotices } from './compact-nudge'
import { parseLive, KIND_PROTOCOL, KIND_PATH, type EndpointKind, type ParsedLive } from './live-request'
import { meterJson, LiveStreamMeter } from './live-meter'
import { describeOdd, recoverJson } from './odd-response'
import { clientIp } from './client-ip'
import { availableMicroCny, listKeyModels } from './key-info'
import { releaseStalePending, settleFailure } from './auto-release'
import { noteFailure, noteSuccess, pausedSeconds } from './breaker'
import { NotSentError } from './egress'
import { formatCny } from '../money'
import { CONTEXT_CODE, contextMessage, promptTokens, rememberSize, stillOverLimit } from './context-limit'
import { hasForeignHistory, saysForeignHistory, stripForeignHistory, stripRemembered, worthStripping } from './foreign-history'

const NONSTREAM_TIMEOUT_MS = 15 * 60 * 1000
const STREAM_TIMEOUT_MS = 30 * 60 * 1000
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024
const SSE_LIMITS = { maxBytes: 256 * 1024 * 1024, maxEvents: 2_000_000, frameBytes: 16 * 1024 * 1024 }
const num = (name: string, fallback: number) => { const v = Number(process.env[name]); return Number.isSafeInteger(v) && v > 0 ? v : fallback }

export function publicGatewayEnabled() { return process.env.YUNMENG_PUBLIC_GATEWAY === 'on' }

function errorBody(kind: EndpointKind, status: number, message: string, code?: string) {
  const type = status === 401 ? 'authentication_error' : status === 402 ? 'insufficient_quota' : status === 403 ? 'permission_error' : status === 404 ? 'not_found_error' : status === 429 ? 'rate_limit_error' : status >= 500 ? (status === 529 ? 'overloaded_error' : 'api_error') : 'invalid_request_error'
  return kind === 'messages' ? { type: 'error', error: { type, message } } : { error: { message, type, code: code ?? type } }
}
export function gatewayError(kind: EndpointKind, status: number, message: string, headers: Record<string, string> = {}, code?: string) {
  return Response.json(errorBody(kind, status, message, code), { status, headers: { 'Cache-Control': 'no-store', ...headers } })
}

async function readText(body: ReadableStream<Uint8Array> | null, limit: number): Promise<{ text: string; bytes: number }> {
  if (!body) throw new RequestFault('缺少请求体')
  const reader = body.getReader(); const parts: Uint8Array[] = []; let bytes = 0
  try {
    while (true) { const { done, value } = await reader.read(); if (done) break; bytes += value.byteLength; if (bytes > limit) throw new RequestFault('请求体超过 ' + Math.floor(limit / 1024 / 1024) + 'MB'); parts.push(value) }
  } finally { try { await reader.cancel() } catch { /* 已结束 */ } reader.releaseLock() }
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)), bytes } } catch { throw new RequestFault('请求体不是有效 UTF-8') }
}
export async function readBody(body: ReadableStream<Uint8Array> | null, limit: number): Promise<{ value: unknown; bytes: number }> {
  const { text, bytes } = await readText(body, limit)
  try { return { value: JSON.parse(text), bytes } } catch { throw new RequestFault('请求体不是有效 JSON') }
}

export async function upstreamMessage(res: Response): Promise<string> { return (await upstreamError(res)).message }
async function upstreamError(res: Response): Promise<{ code: string; message: string }> {
  try {
    const raw = await readBody(res.body, 64 * 1024)
    const b = raw.value as { error?: unknown; message?: unknown }
    const e = b && typeof b === 'object' ? (typeof b.error === 'object' && b.error ? (b.error as { message?: unknown }).message : b.error ?? b.message) : undefined
    const code = b && typeof b === 'object' && typeof b.error === 'object' && b.error ? (b.error as { code?: unknown }).code : undefined
    return { code: typeof code === 'string' ? code : '', message: typeof e === 'string' ? e.replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***').slice(0, 500) : '' }
  } catch { return { code: '', message: '' } }
}

/** 失败原因（写日志和数据库）：密钥打码；JSON 解析错误的原文会带上游内容片段，不保留。 */
function failureDetail(e: unknown): string {
  if (e instanceof SyntaxError) return '上游数据不是有效 JSON'
  return e instanceof Error ? e.message.replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***').slice(0, 200) : 'unknown'
}
/** 说明上游自己出了问题（而不是客户请求有问题）的状态。 */
const UPSTREAM_FAULTS = new Set([401, 403, 429, 503, 529])
const safeCode = (code: string) => /^[a-z0-9_.-]{1,60}$/i.test(code) ? code : ''
/** 上游的报错原文（已打码、截短）和它的请求编号。 */
function faultNote(message: string, headers: Headers): string {
  const id = ['x-oneapi-request-id', 'x-request-id', 'request-id'].map(h => headers.get(h)).find(v => v && /^[A-Za-z0-9_.-]{6,80}$/.test(v))
  return [message.replace(/\s+/g, ' ').trim().slice(0, 100), id ? '上游编号 ' + id : ''].filter(Boolean).join('，')
}
/** 总余额为正、只是被冻结时说明清楚，避免用户误以为要充值。 */
async function insufficientMessage(userId: string): Promise<string> {
  try {
    const m = await availableMicroCny(userId)
    if (m.balance > 0 && m.held > 0) return '可用余额不足：总余额 ' + formatCny(m.balance) + '，其中 ' + formatCny(m.held) + ' 因请求进行中或待核对被冻结。请稍后再试，仍不可用请联系客服'
  } catch { /* 查询失败用通用提示 */ }
  return '余额已用完，请充值后再试'
}

/** 选了密钥分组里没有的模型：写明能用哪些，不替用户换模型。 */
async function unavailableModel(model: unknown, group: string) {
  const usable = await listKeyModels(group).then(rows => rows.map(r => r.id), () => [])
  const list = usable.length ? '可用模型：' + usable.slice(0, 20).join('、') + (usable.length > 20 ? ' 等' : '') + '。请换一个再试' : ''
  return '模型 ' + String(model).slice(0, 80) + ' 不存在或当前密钥分组不可用。' + list
}

const PEEK_MS = 20_000
/**
 * 有的上游先回 200，再在任何输出之前用 response.failed 说验不了加密内容，此时同样没有产生用量。
 * 看到第一个输出事件为止（最多等 20 秒），看过的帧原样交还。
 */
async function peekRejection(events: AsyncGenerator<SseFrame>): Promise<{ rejected: boolean; events: AsyncGenerator<SseFrame> }> {
  const seen: SseFrame[] = []
  let next = events.next()
  next.catch(() => { /* 错误在 replay 里照常抛出 */ })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>(r => { timer = setTimeout(() => r(null), PEEK_MS) })
  const replay = async function* () {
    yield* seen
    for (let r = await next; !r.done; r = await events.next()) yield r.value
  }
  try {
    while (true) {
      const r = await Promise.race([next, timeout])
      if (!r || r.done) break
      const b = JSON.parse(r.value.data) as { type?: string; code?: unknown; message?: unknown; error?: unknown; response?: { error?: unknown; usage?: { total_tokens?: number } | null } }
      if (b.type === 'response.failed' || b.type === 'error') {
        const e = (b.response?.error ?? b.error ?? b) as { code?: unknown; message?: unknown }
        if (!b.response?.usage?.total_tokens && saysForeignHistory(String(e.code ?? ''), String(e.message ?? ''))) return { rejected: true, events }
        break
      }
      // 非 response.* 的事件（如排队时的保活）不算输出，继续往后看
      if (b.type?.startsWith('response.') && b.type !== 'response.created' && b.type !== 'response.in_progress' && b.type !== 'response.queued') break
      seen.push(r.value)
      next = events.next()
      next.catch(() => { /* 同上 */ })
    }
  } catch { /* 交给正常流程报错 */ } finally { clearTimeout(timer) }
  return { rejected: false, events: replay() }
}

const SSE_HEADERS = { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' }
const fullResponse = (model: string, requestId: string) => new Response(new Blob(fullReply(model, requestId).map(f => encodeSse(f) as BlobPart)).stream(), { headers: { ...SSE_HEADERS, 'x-request-id': requestId } })
const LARGE_MESSAGE = '会话体积太大，多半是图片太多。请先压缩上下文（/compact）；仍不行就新建会话'

export async function handleGateway(req: Request, kind: EndpointKind): Promise<Response> {
  if (req.method !== 'POST') return gatewayError(kind, 405, '仅支持 POST')
  const ip = clientIp(req.headers)
  try { if (!(await checkRate('gw-ip:' + ip, num('YUNMENG_IP_RPM', 600), 60)).ok) return gatewayError(kind, 429, '请求过于频繁', { 'Retry-After': '30' }) } catch { return gatewayError(kind, 503, '限流服务暂不可用', { 'Retry-After': '5' }) }
  const plaintext = extractKey(req.headers)
  let found: Awaited<ReturnType<typeof findActiveKeyByHash>> = null
  if (plaintext && plaintext.length <= 256) {
    try { found = await findActiveKeyByHash(hashKey(plaintext)) } catch { return gatewayError(kind, 503, '鉴权暂不可用', { 'Retry-After': '5' }) }
  }
  if (!found) {
    try { if (!(await checkRate('gw-badkey:' + ip, 30, 600)).ok) return gatewayError(kind, 429, '无效密钥尝试过多，请稍后再试', { 'Retry-After': '600' }) } catch { return gatewayError(kind, 503, '限流服务暂不可用') }
    if (plaintext && plaintext.length <= 256 && await isUnpickedLegacyKey(hashKey(plaintext)).catch(() => false)) return gatewayError(kind, 403, LEGACY_KEY_MESSAGE)
    return gatewayError(kind, 401, '无效或已禁用的 API Key')
  }
  const { key, user } = found
  try { if (!(await checkRate('gw-key:' + key.id, num('YUNMENG_KEY_RPM', 120), 60)).ok) return gatewayError(kind, 429, '请求过于频繁', { 'Retry-After': '10' }) } catch { return gatewayError(kind, 503, '限流服务暂不可用') }

  let raw: LiveBody
  try { raw = await readLiveBody(req.body, kind === 'responses' ? 'input_text' : 'text') } catch (e) {
    if (e instanceof Busy) return gatewayError(kind, 503, '正在处理其他很大的会话，请稍后重试', { 'Retry-After': '10' })
    // context_length_exceeded：Codex 不再重试，压缩时会从最旧的内容开始删，直到能发出来
    if (e instanceof BodyTooLarge) { logger.info('会话体积过大，已拒绝', { kind, keyId: key.id, reason: e.message }); if (kind === 'responses' && codexRequest(req.headers) === 'turn') return fullResponse('gpt', randomUUID()); return gatewayError(kind, 400, LARGE_MESSAGE, undefined, kind === 'responses' ? CONTEXT_CODE : undefined) }
    return gatewayError(kind, 400, e instanceof RequestFault ? e.message : '请求无效')
  }
  if (raw.dropped) logger.info('会话体积过大，已去掉较早的图片', { kind, keyId: key.id, receivedMB: Math.round(raw.received / 1048576), sentMB: Math.round(raw.bytes / 1048576), dropped: raw.dropped })
  try { return await handleParsed(req, kind, { key, user }, raw) } finally { raw.release() }
}

type KeyOwner = NonNullable<Awaited<ReturnType<typeof findActiveKeyByHash>>>
async function handleParsed(req: Request, kind: EndpointKind, { key, user }: KeyOwner, raw: LiveBody): Promise<Response> {
  const protocol = KIND_PROTOCOL[kind]
  const model = (raw.value as { model?: unknown })?.model
  let route: RouteSnapshot
  try { route = await resolveRoute({ userId: user.id, keyId: key.id, modelId: typeof model === 'string' ? model : '', protocol }) } catch {
    // Codex（responses）收到 404 会先自动重连 5 次才显示原因，400 则立刻显示
    return gatewayError(kind, kind === 'responses' ? 400 : 404, await unavailableModel(model, key.productGroup))
  }
  if (route.mode === 'real' && !liveGatewayEnabled()) return gatewayError(kind, 503, '服务暂未开放', { 'Retry-After': '60' })
  let parsed: ParsedLive
  try { parsed = parseLive(raw.value, kind, raw.bytes, { cacheWrite: route.costs.cacheWrite !== null }) } catch (e) { return gatewayError(kind, 400, e instanceof RequestFault ? e.message : '请求格式无效') }
  if (parsed.dropped.length) logger.info('丢弃未识别参数', { kind, model: parsed.model, params: parsed.dropped.slice(0, 10).join(',') })

  if (kind === 'responses') parsed = { ...parsed, payload: stripRemembered(key.id, withoutNotices(parsed.payload)) }
  return deliver(req, kind, { key, user, route, received: raw.received, images: raw.images }, parsed)
}

/**
 * 预占 → 派发 → 计量 → 结算。remember 有值表示这是去掉加密内容后的重发（只重发一次）；
 * 重发用新的请求 ID 和新的预占，前一次的预占在重发前已释放。
 */
async function deliver(req: Request, kind: EndpointKind, who: { key: { id: string }; user: { id: string }; route: RouteSnapshot; received: number; images: number }, parsed: ParsedLive, remember?: () => void): Promise<Response> {
  const { key, user, route } = who
  const retryStripped = (requestId: string) => {
    const stripped = stripForeignHistory(key.id, parsed.payload)
    logger.info('旧会话的加密内容被上游拒绝，去掉后重发', { requestId, model: parsed.model })
    return deliver(req, kind, who, { ...parsed, payload: stripped.payload }, stripped.remember)
  }
  const strippable = kind === 'responses' && !remember && hasForeignHistory(parsed.payload)

  const requestId = randomUUID()
  const idHeader = { 'x-request-id': requestId }
  const codex = kind === 'responses' ? codexRequest(req.headers) : null
  const session = codex ? nudgeSession(key.id, parsed.payload) : null
  if (kind === 'responses' && stillOverLimit(key.id, parsed.payload, route.maxPromptTokens)) {
    logger.info('会话仍超出计价上限，未发给上游', { requestId, model: parsed.model })
    if (codex === 'turn' && parsed.stream) return fullResponse(parsed.model, requestId)
    return gatewayError(kind, 400, contextMessage(route.maxPromptTokens), idHeader, CONTEXT_CODE)
  }
  const paused = pausedSeconds(key.id, parsed.model)
  // Codex 收到 503 会自动重试且不显示原因，400 则立刻显示
  if (paused) return gatewayError(kind, kind === 'responses' ? 400 : 503, '上游故障，这个模型连续失败，已暂停调用，没有扣费。请 ' + paused + ' 秒后再试，或先换一个模型', { ...idHeader, 'Retry-After': String(paused) })
  await releaseStalePending(user.id)
  let budget: Awaited<ReturnType<typeof reserveMockBudget>>['budget']
  try {
    const result = await reserveMockBudget({ requestId, userId: user.id, keyId: key.id, checkId: route.checkId, maxInput: Math.max(1, Math.min(route.maxPromptTokens, parsed.inputBound)), maxOutput: parsed.reserveOutput, binding: { id: route.bindingId, revision: route.revision } })
    if (!result.created) return gatewayError(kind, 409, '请求已存在', idHeader)
    budget = result.budget
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    if (/余额不足/.test(msg)) return gatewayError(kind, 402, await insufficientMessage(user.id), idHeader)
    if (/每日限额|并发/.test(msg)) logger.info('请求被本站限制拒绝', { requestId, keyId: key.id, detail: msg })
    if (/每日限额/.test(msg)) return gatewayError(kind, kind === 'responses' ? 400 : 429, '这个密钥已到你设置的每日限额，请在控制台调高，或明天再用', idHeader)
    if (/并发/.test(msg)) return gatewayError(kind, 429, '同时进行的请求太多（每个密钥最多 8 个，每个账号最多 16 个），请等前面的完成', { ...idHeader, 'Retry-After': '10' })
    return gatewayError(kind, 503, '计费服务暂不可用', idHeader)
  }
  /** 请求失败后的处理，返回给客户端看的说明。usageKnown：已有可信用量，留给管理员按实际用量结算。 */
  const settleFailed = async (detail: string, usageKnown = false, outputTokens = 0): Promise<string> => {
    noteFailure(key.id, parsed.model)
    const pending = '上游结果待核对，本次请求暂不扣费，相应金额先冻结。请稍后再试，不要连续重试'
    try {
      if (usageKnown) { await finishBudget(user.id, requestId, 'unknown', detail); return pending }
      const r = await settleFailure(user.id, requestId, detail, { input: Math.min(route.maxPromptTokens, parsed.inputBound / 4), output: outputTokens })
      return r.released ? '上游出错，本次没有扣费，请稍后再试' : pending
    } catch (e) { logger.error('失败请求处理出错，预占保留', { requestId, detail: failureDetail(e) }); return pending }
  }
  const fail = async (detail: string, usageKnown = false) => gatewayError(kind, 503, await settleFailed(detail, usageKnown), idHeader)
  if (req.signal.aborted) {
    try { await finishBudget(user.id, requestId, 'not_dispatched') } catch { /* 失败仍保留预占 */ }
    return gatewayError(kind, 503, '请求未发送，请稍后重试', idHeader)
  }
  try { budget = await claimMockDispatch(user.id, requestId) } catch (e) { return fail('认领派发失败：' + failureDetail(e)) }
  const bound = budget.route
  if (!bound) return fail('缺少路由快照')

  // 派发后不跟随客户端断开：上游已在生成并计费，继续读完以取得可信用量并结算（与官方计费一致）。
  const aborter = new AbortController()
  const signal = AbortSignal.any([aborter.signal, AbortSignal.timeout(parsed.stream ? STREAM_TIMEOUT_MS : NONSTREAM_TIMEOUT_MS)])
  let upstream: Response
  try {
    upstream = await dispatchUpstream(bound, { path: KIND_PATH[kind], payload: { ...parsed.payload, model: bound.upstreamModel }, stream: parsed.stream, signal, clientHeaders: req.headers })
  } catch (e) {
    const detail = failureDetail(e)
    logger.error('上游请求失败', { requestId, model: parsed.model, detail })
    aborter.abort()
    if (e instanceof NotSentError) {
      try { await releaseNotSent(user.id, requestId, detail); noteFailure(key.id, parsed.model); return gatewayError(kind, 503, '上游连接失败，本次请求未发送、不扣费，请稍后重试', { ...idHeader, 'Retry-After': '10' }) } catch { /* 释放失败则按普通失败处理 */ }
    }
    return fail('上游请求失败：' + detail)
  }

  if (!upstream.ok) {
    const status = upstream.status
    const { code, message } = await upstreamError(upstream)
    // 参数类错误（4xx）的原文可能带请求内容，不保存；故障、限流、密钥类的留下来，方便查原因和找上游客服
    const kept = UPSTREAM_FAULTS.has(status) || !NO_USAGE_STATUSES.has(status) ? faultNote(message, upstream.headers) : ''
    if (kept || !NO_USAGE_STATUSES.has(status)) logger.error('上游异常状态', { requestId, status, model: parsed.model, code: safeCode(code), detail: kept })
    if (!NO_USAGE_STATUSES.has(status)) return fail('上游返回 HTTP ' + status + (safeCode(code) ? '（' + code + '）' : '') + (kept ? '：' + kept : ''))
    // 上游繁忙（503、529）也算失败：连续几次就暂停，免得客户端一直重试。限流不算，按上游给的时间重试即可
    if (status === 503 || status === 529) noteFailure(key.id, parsed.model)
    try { await releaseRejected(user.id, requestId, status, kept) } catch { return fail('释放预占失败（上游 HTTP ' + status + '）') }
    if (strippable && worthStripping(status, code, message)) return retryStripped(requestId)
    if (status === 401 || status === 403) { logger.error('上游鉴权失败，请检查上游密钥', { requestId, status, model: parsed.model }); return gatewayError(kind, 503, '上游渠道暂不可用', { ...idHeader, 'Retry-After': '30' }) }
    if (status === 429) return gatewayError(kind, 429, message || '上游限流，请稍后重试', { ...idHeader, 'Retry-After': upstream.headers.get('retry-after') ?? '10' })
    if (status === 503 || status === 529) return gatewayError(kind, status === 529 ? 529 : 503, message || '上游繁忙，请稍后重试', { ...idHeader, 'Retry-After': upstream.headers.get('retry-after') ?? '10' })
    return gatewayError(kind, status, message || '上游拒绝了请求', idHeader, code === CONTEXT_CODE ? code : undefined)
  }

  remember?.()
  // 记下会话大小，后续明显超限的请求不再发给上游。GPT 超限的这一次照常结算交付；其它模型不能结算，冻结待核对。
  const overLimit = (usage: Parameters<typeof promptTokens>[0]) => {
    if (kind !== 'responses') return false
    rememberSize(key.id, parsed.payload, promptTokens(usage), route.maxPromptTokens)
    return promptTokens(usage) > route.maxPromptTokens
  }
  const settle = (usage: Parameters<typeof recordCnyUsage>[1]) => recordCnyUsage({ requestId, userId: user.id, keyId: key.id, requestedModel: parsed.model, snapshot: budget.snapshot, requireBudget: true, inputBound: parsed.inputBound }, usage)

  if (!parsed.stream) {
    let over = false, usageKnown = false
    try {
      const type = upstream.headers.get('content-type')
      let value: unknown
      if (type?.includes('application/json')) value = (await readBody(upstream.body, MAX_RESPONSE_BYTES)).value
      else {
        const { text } = await readText(upstream.body, MAX_RESPONSE_BYTES)
        logger.error('上游没有按 JSON 返回', { requestId, model: parsed.model, kind, status: upstream.status, detail: describeOdd((type ?? '').toLowerCase(), text), upstream: faultNote('', upstream.headers) })
        try { value = await recoverJson(kind, type, text) } catch (e) { throw new Error([failureDetail(e), faultNote('', upstream.headers)].filter(Boolean).join('，')) }
      }
      const metered = meterJson(kind, value, bound.upstreamModel, parsed.model)
      // 先持久化结算再交付；无可信用量或超预算均不交付内容。
      usageKnown = true
      over = overLimit(metered.usage)
      await settle(metered.usage)
      noteSuccess(key.id, parsed.model)
      try { await touchKeyUsed(key.id) } catch { /* 已结算 */ }
      return Response.json(metered.body, { headers: { 'Cache-Control': 'no-store', ...idHeader } })
    } catch (e) {
      const detail = failureDetail(e)
      logger.error('非流式计量失败', { requestId, detail })
      aborter.abort()
      const held = await fail(detail, usageKnown)
      return over ? gatewayError(kind, 400, contextMessage(route.maxPromptTokens), idHeader, CONTEXT_CODE) : held
    }
  }

  if (!upstream.body || !upstream.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) { await upstream.body?.cancel(); aborter.abort(); return fail('上游未返回流式响应') }
  let events = readSse(upstream.body, signal, SSE_LIMITS)
  if (strippable) {
    const start = await peekRejection(events)
    if (start.rejected) {
      aborter.abort()
      try { await releaseRejected(user.id, requestId, 400) } catch { return fail('释放预占失败（旧会话加密内容）') }
      return retryStripped(requestId)
    }
    events = start.events
  }
  const meter = new LiveStreamMeter(kind, bound.upstreamModel, parsed.model)
  let closed = false, settled = false, over = false
  const errorFrame = (reason: string): SseFrame => {
    const message = reason + '（' + requestId + '）'
    if (kind === 'messages') return { event: 'error', data: JSON.stringify({ type: 'error', error: { type: 'api_error', message } }) }
    // Codex 不认 error 事件里的原因，会当成断线自动重试 5 次，每次再冻结一笔。改用 response.failed 和它认得的、不会重试的错误码。
    if (kind === 'responses') {
      const error = over ? { code: CONTEXT_CODE, message: contextMessage(route.maxPromptTokens) } : { code: 'invalid_prompt', message }
      return { event: 'response.failed', data: JSON.stringify({ type: 'response.failed', response: { id: 'resp_' + requestId, object: 'response', status: 'failed', model: parsed.model, output: [], error, usage: null } }) }
    }
    return { event: null, data: JSON.stringify({ error: { message, type: 'api_error', code: 'api_error' } }) }
  }
  // 单一消费者：上游帧只在这里读取。客户端断开后继续读完上游（不再推送），拿到用量后照常结算。
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const push = (f: SseFrame) => { if (closed) return; try { controller.enqueue(encodeSse(f)) } catch { closed = true } }
      const finish = () => { if (closed) return; closed = true; try { controller.close() } catch { /* 已关闭 */ } }
      void (async () => {
        try {
          let notice = codex === 'turn' && session ? takeNotice(session) : null
          for await (const raw of events) {
            const frame = meter.accept(raw)
            if (!frame) continue
            push(frame)
            if (notice && frame.event === 'response.created') { push(noticeFrame(notice)); notice = null }
          }
          const result = meter.complete()
          if (meter.early.length) logger.info('上游在 response.created 之前先发了其它事件', { requestId, model: parsed.model, types: meter.early.join(',') })
          over = overLimit(result.usage)
          await settle(result.usage)
          settled = true
          noteSuccess(key.id, parsed.model)
          let full = false
          if (session && codex === 'compaction') noteCompacted(session)
          if (session && codex === 'turn') {
            const size = { received: who.received, images: who.images, tokens: promptTokens(result.usage) }
            full = shouldCompact(session, size, route.maxPromptTokens)
            if (full) logger.info('会话快满，让 Codex 先压缩', { requestId, model: parsed.model, receivedMB: Math.round(size.received / 1048576), images: size.images, inputLength: size.tokens })
          }
          for (const f of result.terminal) push(full ? reportFull(f) : f)
          finish()
          try { await touchKeyUsed(key.id) } catch { /* 已结算 */ }
        } catch (e) {
          let reason = '连接中断，本次请求已正常扣费'
          if (!settled) {
            const detail = failureDetail(e)
            // 上游在流里说上下文超限：同样让 Codex 去压缩，而不是当成故障
            if (detail.includes(CONTEXT_CODE)) over = true
            logger.error('流式计量失败', { requestId, detail, ...(meter.early.length ? { early: meter.early.join(',') } : {}) })
            reason = await settleFailed(detail, meter.usageKnown, meter.events)
          }
          push(errorFrame(reason)); finish()
        } finally { aborter.abort() }
      })()
    },
    cancel() { closed = true },
  })
  return new Response(body, { headers: { ...SSE_HEADERS, ...idHeader } })
}
