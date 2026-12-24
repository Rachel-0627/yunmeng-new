/**
 * Codex 会话超出本站的上下文计价上限。
 *
 * 上游能处理更长的请求，但超出已验证的计价范围时本站不能结算，只能冻结待核对。Codex 看不到原因，会自动重试，
 * 每次都再冻结一笔、上游也再算一次。所以：
 *   - 发现超限后，用 Codex 认得的 context_length_exceeded 告诉它，它会停止重试，并在下一步先压缩上下文；
 *   - 按这个会话已知的「字节数 / Token 数」估算后续请求，明显还超限的在发给上游之前就拒绝，不预占、不产生费用。
 */
import { createHash } from 'node:crypto'
import type { TokenUsage } from './usage'

export const CONTEXT_CODE = 'context_length_exceeded'
export const promptTokens = (u: TokenUsage) => u.input + u.cacheRead + u.cacheWrite
export const contextMessage = (limit: number) =>
  '会话太长，超出云梦单次输入上限（' + limit.toLocaleString('en-US') + ' token）。请先压缩上下文（/compact），或新建会话再继续。'

/** 只存在内存里：重启或过期后，最多多发一次超限请求。 */
const TTL_MS = 6 * 60 * 60 * 1000, MAX_SESSIONS = 2000
/** 估算有误差（各段内容的字节密度不同），留 3% 余量，宁可放行也不误拦。 */
const MARGIN = 1.03
const sessions = new Map<string, { tokensPerByte: number; until: number }>()
const sizeOf = (payload: Record<string, unknown>) => Buffer.byteLength(JSON.stringify(payload.input ?? ''))
const sessionId = (keyId: string, payload: Record<string, unknown>) => typeof payload.prompt_cache_key === 'string' && payload.prompt_cache_key
  ? createHash('sha256').update(keyId + '\n' + String(payload.model) + '\n' + payload.prompt_cache_key).digest('base64') : null

export function rememberOverLimit(keyId: string, payload: Record<string, unknown>, tokens: number) {
  const id = sessionId(keyId, payload)
  if (!id) return
  sessions.delete(id); sessions.set(id, { tokensPerByte: tokens / Math.max(1, sizeOf(payload)), until: Date.now() + TTL_MS })
  if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!)
}
export function stillOverLimit(keyId: string, payload: Record<string, unknown>, limit: number): boolean {
  const id = sessionId(keyId, payload), known = id ? sessions.get(id) : undefined
  if (!id || !known) return false
  if (known.until < Date.now()) { sessions.delete(id); return false }
  return sizeOf(payload) * known.tokensPerByte > limit * MARGIN
}
