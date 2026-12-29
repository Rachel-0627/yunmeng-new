/**
 * 连续失败先暂停：同一把密钥用同一个模型连续失败 5 次，暂停 1 分钟再放行，
 * 避免客户端（如 Codex）在上游故障时一直重试，白白产生上游费用。
 * 只存在内存里（单实例部署）；上游繁忙（503、529）也算失败；参数错误、限流不算，成功一次即清零。
 */
const MAX_FAILURES = 5, PAUSE_MS = 60_000, IDLE_MS = 10 * 60_000, MAX_ENTRIES = 5000
const states = new Map<string, { failures: number; until: number; at: number }>()
const idOf = (keyId: string, model: string) => keyId + '\n' + model

/** 还要暂停多少秒；0 表示可以调用。 */
export function pausedSeconds(keyId: string, model: string, now = Date.now()): number {
  const s = states.get(idOf(keyId, model))
  return s && s.until > now ? Math.ceil((s.until - now) / 1000) : 0
}
export function noteFailure(keyId: string, model: string, now = Date.now()) {
  const id = idOf(keyId, model), old = states.get(id)
  const failures = old && now - old.at < IDLE_MS ? old.failures + 1 : 1
  states.delete(id)
  // 到 5 次开始暂停并重新计数；暂停期间才返回的旧请求不延长暂停
  const until = failures >= MAX_FAILURES ? now + PAUSE_MS : old?.until ?? 0
  states.set(id, { failures: failures >= MAX_FAILURES ? 0 : failures, until, at: now })
  if (states.size > MAX_ENTRIES) states.delete(states.keys().next().value!)
}
export function noteSuccess(keyId: string, model: string) { states.delete(idOf(keyId, model)) }
