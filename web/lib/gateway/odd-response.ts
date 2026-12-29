/**
 * 非流式请求，上游却没按 application/json 返回。2026-12-27 泽西 gpt-6-astra 连续 9 笔如此，实际内容没有留下，事后没能复现。
 *   - 内容其实是 JSON，只是类型标错：照常使用；
 *   - 按流式（SSE）返回：拼回完整回答；
 *   - 其它（空、网页等）：报错，写明是什么。只记类型、大小和结构，不记内容，里面可能有客户的对话。
 * 这里只还原格式，模型、状态和用量仍由 meterJson 严格核对，缺用量照样不结算、不交付。
 */
import { object } from './nonstream-request'
import { readSse, type SseFrame } from './sse'
import type { EndpointKind } from './live-request'

type Obj = Record<string, unknown>
const LIMITS = { maxBytes: 32 * 1024 * 1024, maxEvents: 2_000_000, frameBytes: 16 * 1024 * 1024 }

const isSse = (type: string, text: string) => type.startsWith('text/event-stream') || /^(event|data): ?\S/.test(text)

/** 给日志和数据库看的一句话，不含内容。 */
export function describeOdd(type: string, text: string): string {
  const head = text.trimStart()
  const shape = !head ? '空' : isSse(type, head) ? '流式' : /^<(!doctype|html|\?xml)/i.test(head) ? '网页' : /^[[{]/.test(head) ? '不完整的 JSON' : '其它文本'
  return '类型 ' + (/^[a-z0-9.+/-]{1,60}$/.exec(type.split(';')[0].trim())?.[0] ?? '未注明') + '，内容为' + shape + '，' + Buffer.byteLength(text) + ' 字节'
}

export async function recoverJson(kind: EndpointKind, contentType: string | null, text: string): Promise<unknown> {
  const type = (contentType ?? '').toLowerCase()
  const odd = (why = '') => new Error('上游响应不是 JSON（' + describeOdd(type, text) + (why ? '，' + why : '') + '）')
  if (!isSse(type, text.trimStart())) {
    try { return JSON.parse(text) } catch { throw odd() }
  }
  if (kind === 'messages') throw odd()
  const frames: Obj[] = []
  try {
    // 末尾少一个空行也能读完最后一帧
    const events: AsyncGenerator<SseFrame> = readSse(new Response(text.trimStart() + '\n\n').body!, new AbortController().signal, LIMITS)
    for await (const f of events) if (f.data !== '[DONE]') frames.push(object(JSON.parse(f.data)))
  } catch { throw odd('读不完整') }
  const failed = frames.find(f => f.error || f.type === 'error')
  if (failed) return { error: failed.error ?? { code: failed.code } }
  const body = kind === 'chat' ? joinChat(frames) : joinResponse(frames)
  if (!body) throw odd('没有结束')
  return body
}

/** Responses：终止事件里就是完整回答；个别上游在那里留空 output，用逐项完成事件补上。 */
function joinResponse(frames: Obj[]): Obj | null {
  const end = frames.findLast(f => f.type === 'response.completed' || f.type === 'response.incomplete' || f.type === 'response.failed')
  if (!end?.response) return null
  const response = object(end.response)
  if (Array.isArray(response.output) && response.output.length) return response
  const items = frames.filter(f => f.type === 'response.output_item.done' && f.item).sort((a, b) => Number(a.output_index) - Number(b.output_index))
  return { ...response, output: items.map(f => f.item) }
}

/** Chat：把增量拼成一条消息。遇到不认识的增量内容就当作失败，不交付缺内容的回答。 */
function joinChat(frames: Obj[]): Obj | null {
  const message: Obj = { role: 'assistant', content: null }, tools: Obj[] = []
  let finish: unknown = null, usage: unknown, first: Obj | null = null
  for (const f of frames) {
    if (f.usage != null) usage = f.usage
    if (!Array.isArray(f.choices) || !f.choices.length) continue
    first ??= f
    const choice = object(f.choices[0])
    if (f.choices.length > 1 || (choice.index ?? 0) !== 0) return null
    if (choice.finish_reason != null) finish = choice.finish_reason
    for (const [k, v] of Object.entries(object(choice.delta ?? {}))) {
      if (v == null || k === 'role') continue
      if (typeof v === 'string') message[k] = (typeof message[k] === 'string' ? message[k] : '') + v
      else if (k === 'tool_calls' && Array.isArray(v)) v.forEach(t => addTool(tools, object(t)))
      else return null
    }
  }
  if (!first || finish === null) return null
  if (tools.length) message.tool_calls = tools.filter(Boolean)
  return { id: first.id, object: 'chat.completion', created: first.created, model: first.model, choices: [{ index: 0, message, finish_reason: finish }], usage }
}
function addTool(tools: Obj[], part: Obj) {
  const i = Number(part.index ?? 0)
  if (!Number.isSafeInteger(i) || i < 0 || i > 511) throw new Error('工具序号无效')
  const old = tools[i] ?? { type: 'function' }, f = object(old.function ?? {}), add = object(part.function ?? {})
  tools[i] = { ...old, ...(part.id ? { id: part.id } : {}), ...(part.type ? { type: part.type } : {}), function: { name: String(f.name ?? '') + String(add.name ?? ''), arguments: String(f.arguments ?? '') + String(add.arguments ?? '') } }
}
