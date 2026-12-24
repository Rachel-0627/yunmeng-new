/**
 * 3B 真实流量用量计量。原则与 2C/2D 一致：
 *   - 没有可信用量就不结算、不交付结束信号（流式）或内容（非流式），转人工对账；
 *   - 结束帧（含用量的那一帧及之后）先扣住，数据库结算成功后才发给客户端；
 *   - 文本、工具调用、思考等中间帧原样转发（仅把模型名换回用户请求的名字）。
 */
import { object } from './nonstream-request'
import { upstreamModelMatches } from './route-types'
import type { EndpointKind } from './live-request'
import type { TokenUsage } from './usage'
import type { SseFrame } from './sse'

type Obj = Record<string, unknown>
const int = (v: unknown, name: string) => { if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new Error('用量字段无效：' + name); return v }
const optInt = (v: unknown, name: string) => v === undefined || v === null ? 0 : int(v, name)

/**
 * 一些中转站（new-api 系）会在 usage 里同时给两套字段名。只有另一套字段与本协议字段**数值完全一致**
 * （或缓存写入/读取为 0），或另一套字段全部为 0（上游占位）时才接受；任何不一致仍按"混合协议用量"拒绝，转人工对账，绝不猜。
 */
export function assertMirror(u: Obj, expected: Record<string, number>) {
  // 泽西 Gemini 等会附带一整套全为 0 的另一套字段（占位，不代表真实用量）：全为 0 时视为未提供。
  // 只要有一个非 0 值，就回到下面的逐项严格比对，对不上照样拒绝。
  // 必须输入、输出两个主字段都给了且为 0，才算整套占位；只给一个 0（如 output_tokens: 0）仍按严格比对。
  const keys = Object.keys(expected), present = keys.filter(k => k in u && u[k] !== null)
  if (keys.slice(0, 2).every(k => present.includes(k)) && present.every(k => u[k] === 0)) return
  for (const [k, v] of Object.entries(expected)) {
    if (!(k in u) || u[k] === null) continue
    if (typeof u[k] !== 'number' || u[k] !== v) throw new Error('混合协议用量')
  }
}
export function chatUsage(raw: unknown): TokenUsage {
  const u = object(raw)
  const prompt = int(u.prompt_tokens, 'prompt_tokens'), output = int(u.completion_tokens, 'completion_tokens')
  assertMirror(u, { input_tokens: prompt, output_tokens: output, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 })
  const cached = u.prompt_tokens_details == null ? 0 : optInt(object(u.prompt_tokens_details).cached_tokens, 'cached_tokens')
  if (cached > prompt) throw new Error('缓存用量超过输入总量')
  return { input: prompt - cached, cacheRead: cached, cacheWrite: 0, output }
}
export function anthropicUsage(raw: unknown): TokenUsage {
  const u = object(raw)
  if ('prompt_tokens' in u || 'completion_tokens' in u) throw new Error('混合协议用量')
  return { input: int(u.input_tokens, 'input_tokens'), output: int(u.output_tokens, 'output_tokens'), cacheRead: optInt(u.cache_read_input_tokens, 'cache_read_input_tokens'), cacheWrite: optInt(u.cache_creation_input_tokens, 'cache_creation_input_tokens') }
}
export function responsesUsage(raw: unknown): TokenUsage {
  const u = object(raw)
  const input = int(u.input_tokens, 'input_tokens'), output = int(u.output_tokens, 'output_tokens')
  assertMirror(u, { prompt_tokens: input, completion_tokens: output })
  const cached = u.input_tokens_details == null ? 0 : optInt(object(u.input_tokens_details).cached_tokens, 'cached_tokens')
  if (cached > input) throw new Error('缓存用量超过输入总量')
  return { input: input - cached, cacheRead: cached, cacheWrite: 0, output }
}

/** 上游错误代码（如 server_error）附在失败原因后面；只取代码样式的短字符串，不带上游原文。 */
function errorCode(raw: unknown): string {
  const e = raw && typeof raw === 'object' ? raw as Obj : null
  const code = e?.code ?? e?.type
  return typeof code === 'string' && /^[a-z][a-z0-9_.-]{0,59}$/i.test(code) ? '（' + code + '）' : ''
}

/** 非流式响应：校验结构与模型，返回可信用量及改写模型名后的响应体。 */
export function meterJson(kind: EndpointKind, body: unknown, alias: string, publicModel: string): { usage: TokenUsage; body: Obj } {
  const b = object(body)
  if (b.error) throw new Error('上游返回错误' + errorCode(b.error))
  if (!upstreamModelMatches(alias, b.model)) throw new Error('响应模型不匹配')
  if (kind === 'chat') {
    if (!Array.isArray(b.choices) || b.choices.length !== 1) throw new Error('choices 无效')
    return { usage: chatUsage(b.usage), body: { ...b, model: publicModel } }
  }
  if (kind === 'messages') {
    if (b.type !== 'message' || !Array.isArray(b.content)) throw new Error('content 无效')
    return { usage: anthropicUsage(b.usage), body: { ...b, model: publicModel } }
  }
  if (b.object !== 'response' || !['completed', 'incomplete'].includes(String(b.status)) || !Array.isArray(b.output)) throw new Error('response 状态无效')
  return { usage: responsesUsage(b.usage), body: { ...b, model: publicModel } }
}

export class LiveStreamMeter {
  private used: TokenUsage | null = null
  private ended = false
  private started = false
  private anthropic: Obj | null = null
  private sawDelta = false
  private terminal: SseFrame[] = []
  /** response.created 之前收到的事件类型（如上游排队时的保活），供网关记日志。只记类型，不记内容。 */
  readonly early: string[] = []
  constructor(private kind: EndpointKind, private alias: string, private publicModel: string) {}
  /** 已收到的事件数，断流时粗估输出 Token（每个增量约 1 个 Token）。 */
  events = 0
  /** 是否已拿到可信的最终用量（此后的失败应按该用量结算，不能当作零费用）。 */
  get usageKnown() { return this.used !== null }
  private matches(model: unknown) { if (!upstreamModelMatches(this.alias, model)) throw new Error('流式响应模型不匹配') }
  private hold(frame: SseFrame): null { this.terminal.push(frame); return null }

  accept(frame: SseFrame): SseFrame | null {
    if (this.ended) throw new Error('终止事件后仍有数据')
    this.events++
    if (this.kind === 'chat') {
      if (frame.data === '[DONE]') { if (!this.used) throw new Error('缺少最终用量'); this.ended = true; return this.hold({ event: null, data: '[DONE]' }) }
      const b = object(JSON.parse(frame.data))
      if (b.error) throw new Error('上游流式错误' + errorCode(b.error))
      if (b.model !== undefined && b.model !== '') this.matches(b.model)
      if (!Array.isArray(b.choices)) throw new Error('choices 无效')
      const mapped: SseFrame = { event: null, data: JSON.stringify({ ...b, model: this.publicModel }) }
      if (b.usage != null) { if (this.used) throw new Error('重复用量'); this.used = chatUsage(b.usage); return this.hold(mapped) }
      if (this.used) return this.hold(mapped)
      return mapped
    }
    const b = object(JSON.parse(frame.data)), type = b.type
    if (typeof type !== 'string' || (frame.event !== null && frame.event !== type)) throw new Error('事件类型无效')
    if (type === 'error') throw new Error('上游流式错误' + errorCode(b.error ?? { code: b.code }))
    if (this.kind === 'messages') {
      if (type === 'ping') return this.sawDelta ? null : frame
      if (type === 'message_start') {
        if (this.started) throw new Error('重复 message_start')
        const m = object(b.message); this.matches(m.model)
        this.started = true; this.anthropic = { ...object(m.usage) }
        return { event: type, data: JSON.stringify({ ...b, message: { ...m, model: this.publicModel } }) }
      }
      if (!this.started) throw new Error('缺少 message_start')
      if (type === 'message_delta') {
        // usage 为累计值：出现的字段覆盖起始值（含服务端工具后更新的输入用量）。
        if (b.usage != null) this.anthropic = { ...this.anthropic, ...object(b.usage) }
        this.used = anthropicUsage(this.anthropic); this.sawDelta = true
        return this.hold(frame)
      }
      if (type === 'message_stop') { if (!this.used) throw new Error('缺少最终用量'); this.ended = true; return this.hold(frame) }
      if (this.sawDelta) return this.hold(frame)
      if (type.startsWith('content_block_')) return frame
      throw new Error('不支持的事件：' + type.slice(0, 40))
    }
    // Responses API
    const resp = b.response && typeof b.response === 'object' ? b.response as Obj : null
    if (resp && resp.model !== undefined) this.matches(resp.model)
    const mapped: SseFrame = resp ? { event: frame.event, data: JSON.stringify({ ...b, response: { ...resp, model: this.publicModel } }) } : frame
    if (type === 'response.completed' || type === 'response.incomplete' || type === 'response.failed') {
      if (!this.started) throw new Error('缺少 response.created')
      if (!resp || resp.usage == null) throw new Error('终止事件缺少用量：' + type + errorCode(resp?.error))
      this.used = responsesUsage(resp.usage); this.ended = true
      return this.hold(mapped)
    }
    if (type === 'response.created') { if (this.started) throw new Error('重复 response.created'); this.started = true }
    // 上游排队或思考较久时会先发保活等事件：照常转发，不因此断开。结算仍要求见过 response.created 且终止事件带可信用量。
    else if (!this.started && this.early.length < 5) this.early.push(type.slice(0, 40))
    return mapped
  }

  complete(): { usage: TokenUsage; terminal: SseFrame[] } {
    if (!this.used) throw new Error('流未正常结束')
    if (!this.ended) {
      // OpenAI 兼容上游偶有省略 [DONE]；已有最终用量时补发结束标记。Anthropic/Responses 必须有终止事件。
      if (this.kind !== 'chat') throw new Error('流未正常结束')
      this.terminal.push({ event: null, data: '[DONE]' }); this.ended = true
    }
    return { usage: this.used, terminal: this.terminal }
  }
}
