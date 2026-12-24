/**
 * 3B 公开网关：/v1/chat/completions、/v1/messages、/v1/responses。
 *
 * 顺序：IP 限流 → Key 鉴权（错误 Key 按 IP 单独限流防爆破）→ Key 限流 → 有界读取请求 → 解析白名单
 *      → 显式路由 → 预算预占（输入上界由请求字节推导）→ 原子派发认领 → 上游 → 计量 → 先结算后交付。
 *
 * 失败处理：
 *   - 上游明确拒绝（4xx、429、503/529 过载）：确定未产生用量，释放预占，把错误原因转给客户端；
 *   - 其它失败（超时、断线、缺用量、超预算）：保留预占转人工对账，客户端收到 503 且不应自动重试。
 *   - 不记录提示词内容；上游密钥与错误细节不回传。
 */
import { randomUUID } from 'node:crypto'
import { extractKey, hashKey } from '../keys'
import { findActiveKeyByHash, touchKeyUsed, isUnpickedLegacyKey, LEGACY_KEY_MESSAGE } from '../db/queries/keys'
import { checkRate } from '../rate-limit'
import { logger } from '../logger'
import { resolveRoute } from './route-store'
import { reserveMockBudget, claimMockDispatch, finishBudget, releaseRejected, NO_USAGE_STATUSES } from './budget'
import { recordCnyUsage } from './meter'
import { liveGatewayEnabled, type RouteSnapshot } from './route-types'
import { dispatchUpstream } from './dispatch'
import { readSse, encodeSse, type SseFrame } from './sse'
import { RequestFault } from './nonstream-request'
import { parseLive, KIND_PROTOCOL, KIND_PATH, LIVE_MAX_REQUEST_BYTES, type EndpointKind, type ParsedLive } from './live-request'
import { meterJson, LiveStreamMeter } from './live-meter'
import { clientIp } from './client-ip'
import { listKeyModels } from './key-info'
import { CONTEXT_CODE, contextMessage, promptTokens, rememberOverLimit, stillOverLimit } from './context-limit'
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

export async function readBody(body: ReadableStream<Uint8Array> | null, limit: number): Promise<{ value: unknown; bytes: number }> {
  if (!body) throw new RequestFault('缺少请求体')
  const reader = body.getReader(); const parts: Uint8Array[] = []; let bytes = 0
  try {
    while (true) { const { done, value } = await reader.read(); if (done) break; bytes += value.byteLength; if (bytes > limit) throw new RequestFault('请求体超过 ' + Math.floor(limit / 1024 / 1024) + 'MB'); parts.push(value) }
  } finally { try { await reader.cancel() } catch { /* 已结束 */ } reader.releaseLock() }
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)) } catch { throw new RequestFault('请求体不是有效 UTF-8') }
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

export async function handleGateway(req: Request, kind: EndpointKind): Promise<Response> {
  const protocol = KIND_PROTOCOL[kind]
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

  let raw: { value: unknown; bytes: number }
  try { raw = await readBody(req.body, LIVE_MAX_REQUEST_BYTES) } catch (e) { return gatewayError(kind, 400, e instanceof RequestFault ? e.message : '请求无效') }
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

  if (kind === 'responses') parsed = { ...parsed, payload: stripRemembered(key.id, parsed.payload) }
  return deliver(req, kind, { key, user, route }, parsed)
}

/**
 * 预占 → 派发 → 计量 → 结算。remember 有值表示这是去掉加密内容后的重发（只重发一次）；
 * 重发用新的请求 ID 和新的预占，前一次的预占在重发前已释放。
 */
async function deliver(req: Request, kind: EndpointKind, who: { key: { id: string }; user: { id: string }; route: RouteSnapshot }, parsed: ParsedLive, remember?: () => void): Promise<Response> {
  const { key, user, route } = who
  const retryStripped = (requestId: string) => {
    const stripped = stripForeignHistory(key.id, parsed.payload)
    logger.info('旧会话的加密内容被上游拒绝，去掉后重发', { requestId, model: parsed.model })
    return deliver(req, kind, who, { ...parsed, payload: stripped.payload }, stripped.remember)
  }
  const strippable = kind === 'responses' && !remember && hasForeignHistory(parsed.payload)

  const requestId = randomUUID()
  const idHeader = { 'x-request-id': requestId }
  if (kind === 'responses' && stillOverLimit(key.id, parsed.payload, route.maxPromptTokens)) {
    logger.info('会话仍超出计价上限，未发给上游', { requestId, model: parsed.model })
    return gatewayError(kind, 400, contextMessage(route.maxPromptTokens), idHeader, CONTEXT_CODE)
  }
  let budget: Awaited<ReturnType<typeof reserveMockBudget>>['budget']
  try {
    const result = await reserveMockBudget({ requestId, userId: user.id, keyId: key.id, checkId: route.checkId, maxInput: Math.max(1, Math.min(route.maxPromptTokens, parsed.inputBound)), maxOutput: parsed.reserveOutput, binding: { id: route.bindingId, revision: route.revision } })
    if (!result.created) return gatewayError(kind, 409, '请求已存在', idHeader)
    budget = result.budget
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    if (/余额不足/.test(msg)) return gatewayError(kind, 402, '余额已用完，请充值后再试', idHeader)
    if (/每日限额|并发/.test(msg)) return gatewayError(kind, 429, '超过密钥每日限额或并发上限', { ...idHeader, 'Retry-After': '10' })
    return gatewayError(kind, 503, '计费服务暂不可用', idHeader)
  }
  const hold = async (dispatched: boolean, status = 503) => {
    try { await finishBudget(user.id, requestId, dispatched ? 'unknown' : 'not_dispatched') } catch { /* 失败仍保留预占 */ }
    return gatewayError(kind, status, dispatched ? '上游结果待核对，本次请求暂不扣费，请勿自动重试' : '请求未发送，请稍后重试', idHeader)
  }
  if (req.signal.aborted) return hold(false)
  try { budget = await claimMockDispatch(user.id, requestId) } catch { return hold(true) }
  const bound = budget.route
  if (!bound) return hold(true)

  // 派发后不跟随客户端断开：上游已在生成并计费，继续读完以取得可信用量并结算（与官方计费一致）。
  const aborter = new AbortController()
  const signal = AbortSignal.any([aborter.signal, AbortSignal.timeout(parsed.stream ? STREAM_TIMEOUT_MS : NONSTREAM_TIMEOUT_MS)])
  let upstream: Response
  try {
    upstream = await dispatchUpstream(bound, { path: KIND_PATH[kind], payload: { ...parsed.payload, model: bound.upstreamModel }, stream: parsed.stream, signal, clientHeaders: req.headers })
  } catch (e) {
    logger.error('上游请求失败', { requestId, model: parsed.model, detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown' })
    aborter.abort(); return hold(true)
  }

  if (!upstream.ok) {
    const status = upstream.status
    const { code, message } = await upstreamError(upstream)
    if (!NO_USAGE_STATUSES.has(status)) { logger.error('上游异常状态', { requestId, status }); return hold(true) }
    try { await releaseRejected(user.id, requestId, status) } catch { return hold(true) }
    if (strippable && worthStripping(status, code, message)) return retryStripped(requestId)
    if (status === 401 || status === 403) { logger.error('上游鉴权失败，请检查上游密钥', { requestId, status, model: parsed.model }); return gatewayError(kind, 503, '上游渠道暂不可用', { ...idHeader, 'Retry-After': '30' }) }
    if (status === 429) return gatewayError(kind, 429, message || '上游限流，请稍后重试', { ...idHeader, 'Retry-After': upstream.headers.get('retry-after') ?? '10' })
    if (status === 503 || status === 529) return gatewayError(kind, status === 529 ? 529 : 503, message || '上游繁忙，请稍后重试', { ...idHeader, 'Retry-After': upstream.headers.get('retry-after') ?? '10' })
    return gatewayError(kind, status, message || '上游拒绝了请求', idHeader, code === CONTEXT_CODE ? code : undefined)
  }

  remember?.()
  // 上游已处理但超出计价上限：不能结算，照旧冻结待核对；记下来，后续仍超限的请求不再发给上游。
  const overLimit = (usage: Parameters<typeof promptTokens>[0]) => {
    if (kind !== 'responses' || promptTokens(usage) <= route.maxPromptTokens) return false
    rememberOverLimit(key.id, parsed.payload, promptTokens(usage))
    return true
  }
  const settle = (usage: Parameters<typeof recordCnyUsage>[1]) => recordCnyUsage({ requestId, userId: user.id, keyId: key.id, requestedModel: parsed.model, snapshot: budget.snapshot, requireBudget: true }, usage)

  if (!parsed.stream) {
    let over = false
    try {
      if (!upstream.headers.get('content-type')?.includes('application/json')) throw new Error('上游响应不是 JSON')
      const body = await readBody(upstream.body, MAX_RESPONSE_BYTES)
      const metered = meterJson(kind, body.value, bound.upstreamModel, parsed.model)
      // 先持久化结算再交付；无可信用量或超预算均不交付内容。
      over = overLimit(metered.usage)
      await settle(metered.usage)
      try { await touchKeyUsed(key.id) } catch { /* 已结算 */ }
      return Response.json(metered.body, { headers: { 'Cache-Control': 'no-store', ...idHeader } })
    } catch (e) {
      logger.error('非流式计量失败', { requestId, detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown' })
      aborter.abort()
      const held = await hold(true)
      return over ? gatewayError(kind, 400, contextMessage(route.maxPromptTokens), idHeader, CONTEXT_CODE) : held
    }
  }

  if (!upstream.body || !upstream.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) { await upstream.body?.cancel(); aborter.abort(); return hold(true) }
  let events = readSse(upstream.body, signal, SSE_LIMITS)
  if (strippable) {
    const start = await peekRejection(events)
    if (start.rejected) {
      aborter.abort()
      try { await releaseRejected(user.id, requestId, 400) } catch { return hold(true) }
      return retryStripped(requestId)
    }
    events = start.events
  }
  const meter = new LiveStreamMeter(kind, bound.upstreamModel, parsed.model)
  const markUnknown = async () => { try { await finishBudget(user.id, requestId, 'unknown') } catch { /* 保留预占 */ } }
  let closed = false, settled = false, over = false
  const errorFrame = (): SseFrame => {
    const message = '流式请求结果待核对，本次暂不扣费，请勿自动重试（' + requestId + '）'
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
          for await (const raw of events) { const frame = meter.accept(raw); if (frame) push(frame) }
          const result = meter.complete()
          if (meter.early.length) logger.info('上游在 response.created 之前先发了其它事件', { requestId, model: parsed.model, types: meter.early.join(',') })
          over = overLimit(result.usage)
          await settle(result.usage)
          settled = true
          for (const f of result.terminal) push(f)
          finish()
          try { await touchKeyUsed(key.id) } catch { /* 已结算 */ }
        } catch (e) {
          if (!settled) { logger.error('流式计量失败', { requestId, detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown', ...(meter.early.length ? { early: meter.early.join(',') } : {}) }); await markUnknown() }
          push(errorFrame()); finish()
        } finally { aborter.abort() }
      })()
    },
    cancel() { closed = true },
  })
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', ...idHeader } })
}
