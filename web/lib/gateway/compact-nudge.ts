/**
 * Codex 对话快满时，让它自己先压缩；压缩不了就提前提醒，不等到发不出去。
 *
 * Codex 只看每次回复里的用量决定要不要自动压缩：图片体积、云梦的单次上限它都不知道。
 * 所以快满时把「给 Codex 看的用量」报成已满，它会在下一步（工具调用之间或下一句话之前）先压缩再继续。
 * 只改发给 Codex 的数字；扣费、账单和日志都用上游的真实用量。
 *
 * 提醒是回复里单独的一条消息，会留在用户的对话记录里；再发给上游前去掉，不影响模型。
 */
import { createHash, randomUUID } from 'node:crypto'
import { MAX_IMAGES } from './large-body'
import type { SseFrame } from './sse'

const MB = 1024 * 1024
/** 早于 16MB 就开始压缩，这样压缩时图片还都在。 */
const NEAR_BYTES = 12 * MB, NEAR_IMAGES = Math.floor(MAX_IMAGES * 0.8), NEAR_TOKENS = 0.9
/** 和导入设置（model_context_window = 272000）的自动压缩点一致；超过 27.2 万后上游输入按 2 倍计费。 */
const COMPACT_TOKENS = 244_800
/** 比 Codex 任何模型的窗口都大。 */
const FULL_TOKENS = 1_000_000
/** 压缩过还是很大：再涨四分之一才再试一次，免得每句话都压缩、一直花钱。 */
const REGROW = 1.25
/** 报满这么多次还没压缩，多半是用户关了自动压缩。 */
const IGNORED_AFTER = 3, REMIND_EVERY = 5

export const NOTICE = '【云梦提醒】'
const STILL_BIG = NOTICE + '这个对话压缩后仍然很大，快到云梦的单次上限了。请尽早新建对话：让新对话读取这个对话的本地记录，整理出要点再继续。'
const NOT_COMPACTING = NOTICE + '这个对话快满了，Codex 还没有自动压缩。请现在输入 /compact 压缩，压缩后可以接着聊。'
const FULL = NOTICE + '这个对话已经满了，刚才这句没有发给模型，也没有扣费。请再发一次，Codex 会先自动压缩再回答；如果又看到这条提醒，请输入 /compact。'

type Size = { received: number; images: number; tokens: number }
type State = { compacted: boolean; ignored: number; stuck: Size | null; notice: string | null; until: number }
/** 只存在内存里：重启后最多多压缩一次。 */
const TTL_MS = 6 * 60 * 60 * 1000, MAX_SESSIONS = 2000
const sessions = new Map<string, State>()

/** 不是 Codex 的客户端返回 null，不做任何处理。 */
export function codexRequest(headers: Headers): 'turn' | 'compaction' | 'other' | null {
  const raw = headers.get('x-codex-turn-metadata')
  if (!raw) return null
  try {
    const kind = (JSON.parse(raw) as { request_kind?: unknown }).request_kind
    return kind === 'turn' || kind === 'compaction' ? kind : 'other'
  } catch { return null }
}
export function nudgeSession(keyId: string, payload: Record<string, unknown>) {
  return typeof payload.prompt_cache_key === 'string' && payload.prompt_cache_key
    ? createHash('sha256').update(keyId + '\n' + payload.prompt_cache_key).digest('base64') : null
}
function stateOf(id: string): State | undefined {
  const s = sessions.get(id)
  if (s && s.until < Date.now()) { sessions.delete(id); return undefined }
  return s
}
function save(id: string, s: Omit<State, 'until'>) {
  sessions.delete(id); sessions.set(id, { ...s, until: Date.now() + TTL_MS })
  if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!)
}

/** 压缩请求成功后调用。 */
export function noteCompacted(id: string) {
  const s = stateOf(id)
  if (s) save(id, { ...s, compacted: true, ignored: 0 })
}
/** 上一轮留下的提醒，取一次就清掉。 */
export function takeNotice(id: string): string | null {
  const s = stateOf(id)
  if (!s?.notice) return null
  save(id, { ...s, notice: null })
  return s.notice
}
/** 一次对话成功后调用：返回 true 表示这次要报满，让 Codex 去压缩。 */
export function shouldCompact(id: string, size: Size, tokenLimit: number): boolean {
  if (size.received <= NEAR_BYTES && size.images <= NEAR_IMAGES && size.tokens <= Math.min(COMPACT_TOKENS, tokenLimit * NEAR_TOKENS)) { sessions.delete(id); return false }
  const s = stateOf(id) ?? { compacted: false, ignored: 0, stuck: null, notice: null }
  if (s.compacted) { save(id, { compacted: false, ignored: 0, stuck: size, notice: STILL_BIG }); return false }
  if (s.stuck && size.received < s.stuck.received * REGROW && size.images < s.stuck.images * REGROW + 1 && size.tokens < s.stuck.tokens * REGROW) return false
  const ignored = s.ignored + 1
  save(id, { ...s, stuck: null, ignored, notice: ignored >= IGNORED_AFTER && (ignored - IGNORED_AFTER) % REMIND_EVERY === 0 ? NOT_COMPACTING : s.notice })
  return true
}

/** 去掉历史里的提醒，模型不用看到。 */
export function withoutNotices(payload: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(payload.input)) return payload
  const isNotice = (v: unknown) => {
    const m = v as { role?: unknown; content?: { text?: unknown }[] } | null
    return m?.role === 'assistant' && Array.isArray(m.content) && m.content.length === 1 && typeof m.content[0]?.text === 'string' && m.content[0].text.startsWith(NOTICE)
  }
  const input = payload.input.filter(v => !isNotice(v))
  return input.length === payload.input.length ? payload : { ...payload, input }
}

const frame = (type: string, body: object): SseFrame => ({ event: type, data: JSON.stringify({ type, ...body }) })
export const noticeFrame = (text: string) => frame('response.output_item.done', { output_index: 0, item: { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] } })

/** 把最后一帧里的用量报成已满。 */
export function reportFull(f: SseFrame): SseFrame {
  if (f.event !== 'response.completed') return f
  const b = JSON.parse(f.data) as { response: { usage: { output_tokens?: number } } }
  b.response.usage = { ...b.response.usage, ...fullUsage(b.response.usage.output_tokens ?? 0) }
  return { ...f, data: JSON.stringify(b) }
}
const fullUsage = (output: number) => ({ input_tokens: FULL_TOKENS, output_tokens: output, total_tokens: FULL_TOKENS + output })

/** 已经满了、没有发给上游：用一条正常的回复说明，并让 Codex 在下一句话之前先压缩。报错的话它不会压缩。 */
export function fullReply(model: string, requestId: string): SseFrame[] {
  const response = { id: 'resp_' + randomUUID().replaceAll('-', ''), object: 'response', model, status: 'in_progress', output: [], usage: null, metadata: { request_id: requestId } }
  return [
    frame('response.created', { response }),
    noticeFrame(FULL),
    frame('response.completed', { response: { ...response, status: 'completed', usage: { ...fullUsage(0), input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } }),
  ]
}
