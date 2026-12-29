/** 上游没按 JSON 返回时的还原（零网络）。运行：tsx ops/verify-odd-response.ts */
import assert from 'node:assert/strict'
import { describeOdd, recoverJson } from '../lib/gateway/odd-response'
import { meterJson } from '../lib/gateway/live-meter'

const sse = (...d: unknown[]) => d.map(x => 'data: ' + (typeof x === 'string' ? x : JSON.stringify(x)) + '\n\n').join('')
const T = 'text/event-stream'
type Chat = { choices: { message: Record<string, unknown>; finish_reason: string }[] }
async function main() {
  const c = (delta: unknown, finish: string | null = null) => ({ id: 'c', model: 'm', created: 1, choices: [{ index: 0, delta, finish_reason: finish }] })
  const usage = { prompt_tokens: 3, completion_tokens: 2 }
  // 文字、思考、两个并行工具
  const chat = await recoverJson('chat', T, sse(c({ role: 'assistant', content: '' }), c({ reasoning_content: '想' }), c({ content: '你' }), c({ content: '好' }), c({ tool_calls: [{ index: 1, id: 'b', function: { name: 'g', arguments: '{"x"' } }] }), c({ tool_calls: [{ index: 0, id: 'a', function: { name: 'f', arguments: '{}' } }] }), c({ tool_calls: [{ index: 1, function: { arguments: ':1}' } }] }), c({}, 'tool_calls'), { id: 'c', model: 'm', choices: [], usage }, '[DONE]')) as Chat
  assert.deepEqual(chat.choices[0], { index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: '你好', reasoning_content: '想', tool_calls: [{ type: 'function', id: 'a', function: { name: 'f', arguments: '{}' } }, { type: 'function', id: 'b', function: { name: 'g', arguments: '{"x":1}' } }] } })
  assert.equal(meterJson('chat', chat, 'm', 'p').usage.output, 2)
  // 缺用量：能拼回，但计量拒绝；没有结束、报错、不认识的增量也都不交付
  const noUsage = await recoverJson('chat', T, sse(c({ content: 'x' }, 'stop')))
  assert.throws(() => meterJson('chat', noUsage, 'm', 'p'))
  await assert.rejects(recoverJson('chat', T, sse(c({ content: 'x' }))), /没有结束/)
  await assert.rejects(recoverJson('chat', T, sse(c({ audio: {} }, 'stop'))), /没有结束/)
  const err = await recoverJson('chat', T, sse({ error: { code: 'server_error', message: 'x' } }))
  assert.throws(() => meterJson('chat', err, 'm', 'p'), /server_error/)
  // Responses：终止事件的 output 为空时用逐项事件补上；没有类型说明也能认出流式
  const r = { object: 'response', model: 'm', status: 'completed', error: null, output: [], usage: { input_tokens: 1, output_tokens: 1 } }
  const item = { type: 'message', id: 'i' }
  const got = await recoverJson('responses', null, sse({ type: 'response.created', response: { ...r, status: 'in_progress', usage: null } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: r })) as { output: unknown[] }
  assert.deepEqual(got.output, [item]); meterJson('responses', got, 'm', 'p')
  await assert.rejects(recoverJson('responses', T, sse({ type: 'response.created', response: r })), /没有结束/)
  await assert.rejects(recoverJson('messages', T, sse({ type: 'ping' })), /内容为流式/)
  // 说明里只有类型和大小，没有内容
  assert.equal(describeOdd('', ''), '类型 未注明，内容为空，0 字节')
  assert.equal(describeOdd('text/plain; charset=utf-8', '机密'), '类型 text/plain，内容为其它文本，6 字节')
  assert.equal(describeOdd('<x>', '{"a'), '类型 未注明，内容为不完整的 JSON，3 字节')
  await assert.rejects(recoverJson('chat', 'text/plain', '机密'), (e: Error) => !e.message.includes('机密'))
  console.log('上游非 JSON 响应：流式拼回、类型标错、报错与不完整内容 通过')
}
void main().catch(e => { console.error(e); process.exit(1) })
