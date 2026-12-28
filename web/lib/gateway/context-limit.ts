/**
 * Codex 会话超出本站的上下文上限。
 *
 * GPT 超限但上游已处理的请求照常交付、按实际用量收费（见 meter.ts）。之后的请求按这个会话已知的「字节数 / Token 数」估算，
 * 明显还超限的在发给上游之前就拒绝，不预占、不产生费用，并用 Codex 认得的 context_length_exceeded 告诉它：
 * 它会停止重试，并在下一步先压缩上下文。加密内容的 Token 数算不准，所以只能拦下一部分。
 */
import { createHash } from 'node:crypto'
import { textBytes } from './large-body'
import type { TokenUsage } from './usage'

export const CONTEXT_CODE = 'context_length_exceeded'
export const promptTokens = (u: TokenUsage) => u.input + u.cacheRead + u.cacheWrite
export const contextMessage = (limit: number) =>
  '会话太长，超出云梦单次输入上限（' + limit.toLocaleString('en-US') + ' token）。请先压缩上下文（/compact），或新建会话再继续。'

/** 只存在内存里：重启或过期后，最多多发一次超限请求。 */
const TTL_MS = 6 * 60 * 60 * 1000, MAX_SESSIONS = 2000
/** 估算有误差（各段内容的字节密度不同），宁可放行也不误拦：已经超限过的会话留 3% 余量，从没超限过的留 15%。 */
const MARGIN = 1.03, MARGIN_UNSEEN = 1.15
const sessions = new Map<string, { tokensPerByte: number; over: boolean; until: number }>()
/** 只算文字：图片字节多、Token 少，算进来会把刚发了图片的会话误判成太长。 */
const sizeOf = textBytes
const sessionId = (keyId: string, payload: Record<string, unknown>) => typeof payload.prompt_cache_key === 'string' && payload.prompt_cache_key
  ? createHash('sha256').update(keyId + '\n' + String(payload.model) + '\n' + payload.prompt_cache_key).digest('base64') : null

export function rememberSize(keyId: string, payload: Record<string, unknown>, tokens: number, limit: number) {
  const id = sessionId(keyId, payload)
  // 会话还短时，固定说明占比大，比例没有参考价值
  if (!id || tokens < limit / 2) return
  sessions.delete(id); sessions.set(id, { tokensPerByte: tokens / Math.max(1, sizeOf(payload)), over: tokens > limit, until: Date.now() + TTL_MS })
  if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!)
}
export function stillOverLimit(keyId: string, payload: Record<string, unknown>, limit: number): boolean {
  const id = sessionId(keyId, payload), known = id ? sessions.get(id) : undefined
  if (!id || !known) return false
  if (known.until < Date.now()) { sessions.delete(id); return false }
  return sizeOf(payload) * known.tokensPerByte > limit * (known.over ? MARGIN : MARGIN_UNSEEN)
}
