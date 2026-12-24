/**
 * 接着问别处开的 Codex 会话（如 ChatGPT 订阅）：旧会话里带着只有原账号能解开的加密内容，
 * 上游验不了就会拒绝整个请求。被拒后去掉这些加密内容重发一次，对话文字和工具记录原样保留。
 *
 *   - 只在上游明确拒绝（没有产生用量）之后才重发，所以不会重复扣费；没被拒的请求一个字节都不动。
 *   - 去掉的是：模型的隐藏思考、其它条目里的加密片段。
 *   - 官方压缩过的会话，早期内容只存在加密摘要里，去掉就真的没有了：换成一句说明，让模型告诉用户，不装作还记得。
 *
 * 做法参照 CC Switch 的 opaque_state_rectifier.rs。
 */
import { createHash } from 'node:crypto'

type Item = Record<string, unknown>
const COMPACTION = new Set(['compaction', 'context_compaction', 'compaction_summary'])
/** 这些条目的 id 可以省略；留着时上游可能按 id 去找已去掉的思考条目。 */
const OPTIONAL_ID = new Set(['message', 'function_call', 'custom_tool_call'])
const OMITTED = '[加密内容已省略]'
export const LOST_SUMMARY_NOTE = '【系统说明】这个会话之前在另一个账号下压缩过，更早的对话只剩一份当前线路解不开的加密摘要，已经去掉。你现在看不到那部分的助手回复和操作记录。如果本会话里还没有告诉过用户，请先用一句话说明这一点；需要早期细节时，重新读项目文件或向用户询问，不要猜测。'

const isItem = (v: unknown): v is Item => !!v && typeof v === 'object' && !Array.isArray(v)
const inputOf = (payload: Item): Item[] => Array.isArray(payload.input) ? payload.input.filter(isItem) : []
const isSecretPart = (v: unknown) => isItem(v) && v.type === 'encrypted_content'

/** 条目里的加密内容；没有则返回空串。 */
function secret(item: Item): string {
  const parts = [item.output, item.content].flatMap(v => Array.isArray(v) ? v.filter(isSecretPart) : [])
  const own = typeof item.encrypted_content === 'string' ? item.encrypted_content : ''
  return own + parts.map(p => String((p as Item).encrypted_content ?? '')).join('')
}
const mark = (item: Item) => createHash('sha256').update(secret(item)).digest('base64')

/** 主 agent 派给子 agent 的任务（放在最后）本身是加密的：去掉就没有任务了，不动它，让上游照常报错。 */
function isSealedTask(items: Item[], index: number) {
  return items[index].type === 'agent_message' && items.slice(index + 1).every(i => i.type === 'compaction_trigger' || i.type === 'additional_tools')
}
function lastSecret(items: Item[]) {
  for (let i = items.length - 1; i >= 0; i--) if (secret(items[i]) && !isSealedTask(items, i)) return i
  return -1
}

export function hasForeignHistory(payload: Item) { return lastSecret(inputOf(payload)) >= 0 }

/** 去掉第 0 到 last 项里的加密内容；之后的（云梦自己的线路产生的）保留。 */
function stripUpTo(payload: Item, last: number): Item {
  let noted = false
  const input = inputOf(payload).flatMap((item, i) => {
    if (i > last) return [item]
    const type = String(item.type ?? 'message')
    if (type === 'reasoning') return []
    if (COMPACTION.has(type)) {
      if (noted || !secret(item)) return []
      noted = true
      return [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: LOST_SUMMARY_NOTE }] }]
    }
    const next: Item = { ...item }
    delete next.encrypted_content
    if (OPTIONAL_ID.has(type)) delete next.id
    for (const k of ['output', 'content']) if (Array.isArray(next[k])) next[k] = (next[k] as unknown[]).map(p => isSecretPart(p) ? { type: 'input_text', text: OMITTED } : p)
    return [next]
  })
  return { ...payload, input }
}

/**
 * 记住每个会话去到了哪一条，后续请求直接去掉，不用每一步都先被拒一次。
 * 只存在内存里：重启或过期后最多多被拒一次，结果一样。
 */
const TTL_MS = 6 * 60 * 60 * 1000, MAX_SESSIONS = 2000
const sessions = new Map<string, { mark: string; until: number }>()
const sessionId = (keyId: string, payload: Item) => typeof payload.prompt_cache_key === 'string' && payload.prompt_cache_key
  ? createHash('sha256').update(keyId + '\n' + payload.prompt_cache_key).digest('base64') : null

/** 这个会话之前被拒过：先去掉当时那些加密内容。 */
export function stripRemembered(keyId: string, payload: Item): Item {
  const id = sessionId(keyId, payload), known = id ? sessions.get(id) : undefined
  if (!id || !known) return payload
  if (known.until < Date.now()) { sessions.delete(id); return payload }
  const items = inputOf(payload)
  const at = items.findLastIndex(i => secret(i) !== '' && mark(i) === known.mark)
  return at < 0 ? payload : stripUpTo(payload, at)
}

/** 上游拒绝后：去掉全部加密内容。remember 在重发成功后调用。 */
export function stripForeignHistory(keyId: string, payload: Item): { payload: Item; remember: () => void } {
  const items = inputOf(payload), last = lastSecret(items)
  return {
    payload: stripUpTo(payload, last),
    remember: () => {
      const id = sessionId(keyId, payload)
      if (!id || last < 0) return
      sessions.delete(id); sessions.set(id, { mark: mark(items[last]), until: Date.now() + TTL_MS })
      if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!)
    },
  }
}

/** 上游明说验不了加密内容。 */
export function saysForeignHistory(code: string, message: string) {
  return code === 'invalid_encrypted_content'
    || /encrypted[_ `]*(content|reasoning)/i.test(message) && /could not be|cannot be|did not match|not issued|invalid|decrypt/i.test(message)
    || /Items are not persisted when/i.test(message)
}
/**
 * HTTP 错误要不要去掉加密内容重试。400/422 都试一次：中转常把原始报错改写成笼统的一句，认不出原因；
 * 这两种状态都没有产生用量，多试一次不花钱。上下文超长除外，重试没有意义。
 */
export function worthStripping(status: number, code: string, message: string) {
  if (code === 'context_length_exceeded' || /context (window|length)|too long/i.test(message)) return false
  return status === 400 || status === 422 || (status === 404 && saysForeignHistory(code, message))
}
