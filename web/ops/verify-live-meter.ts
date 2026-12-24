/** 真实流量用量解析：镜像字段（两套字段名数值一致）可接受，不一致或缺失仍拒绝。 */
import assert from 'node:assert/strict'
import { chatUsage, responsesUsage, anthropicUsage, LiveStreamMeter } from '../lib/gateway/live-meter'
assert.deepEqual(chatUsage({ prompt_tokens: 100, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 40 } }), { input: 60, cacheRead: 40, cacheWrite: 0, output: 7 })
// new-api 中转站会同时给 prompt_tokens 与 input_tokens
assert.deepEqual(chatUsage({ prompt_tokens: 3566, completion_tokens: 5, input_tokens: 3566, output_tokens: 5, input_tokens_details: null, prompt_tokens_details: { cached_tokens: 3563 }, claude_cache_creation_5_m_tokens: 0 }), { input: 3, cacheRead: 3563, cacheWrite: 0, output: 5 })
for (const u of [{ prompt_tokens: 10, completion_tokens: 1, input_tokens: 11 }, { prompt_tokens: 10, completion_tokens: 1, output_tokens: 0 }, { prompt_tokens: 10, completion_tokens: 1, cache_creation_input_tokens: 3 }, { prompt_tokens: 10, completion_tokens: 1, cache_read_input_tokens: 2 }, { input_tokens: 10, output_tokens: 1 }])
  assert.throws(() => chatUsage(u), JSON.stringify(u))
// 泽西 Gemini：另一套字段整套为 0 的占位 → 忽略，按 prompt/completion 计费
assert.deepEqual(chatUsage({ prompt_tokens: 27, completion_tokens: 88, input_tokens: 0, output_tokens: 0, input_tokens_details: null, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens_details: { reasoning_tokens: 87 }, claude_cache_creation_5_m_tokens: 0 }), { input: 27, cacheRead: 0, cacheWrite: 0, output: 88 })
// 占位里只要有一个非 0 且对不上，仍然拒绝
for (const u of [{ prompt_tokens: 27, completion_tokens: 88, input_tokens: 0, output_tokens: 5 }, { prompt_tokens: 27, completion_tokens: 88, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 4 }])
  assert.throws(() => chatUsage(u), JSON.stringify(u))
assert.deepEqual(responsesUsage({ input_tokens: 50, output_tokens: 3, prompt_tokens: 50, completion_tokens: 3, input_tokens_details: { cached_tokens: 10 } }), { input: 40, cacheRead: 10, cacheWrite: 0, output: 3 })
assert.throws(() => responsesUsage({ input_tokens: 50, output_tokens: 3, prompt_tokens: 49 }))
assert.throws(() => anthropicUsage({ input_tokens: 5, output_tokens: 1, prompt_tokens: 5 }))
// Responses：上游排队时在 response.created 之前发保活，不能因此断开；计费仍只认终止事件里的用量
const ev = (type: string, extra: object = {}) => ({ event: type, data: JSON.stringify({ type, ...extra }) })
const done = ev('response.completed', { response: { model: 'up-1', status: 'completed', usage: { input_tokens: 9, output_tokens: 2 } } })
const early = new LiveStreamMeter('responses', 'up-1', 'pub-1')
assert.deepEqual(early.accept(ev('keepalive', { sequence_number: 0 })), ev('keepalive', { sequence_number: 0 }))
assert.ok(early.accept(ev('response.created', { response: { model: 'up-1' } })))
assert.ok(early.accept(ev('keepalive')))
assert.equal(early.accept(done), null)
assert.deepEqual(early.complete().usage, { input: 9, cacheRead: 0, cacheWrite: 0, output: 2 })
assert.deepEqual(early.early, ['keepalive'])
// 从未见过 response.created 的流仍不结算；模型不符、上游报错仍立即拒绝
const bare = new LiveStreamMeter('responses', 'up-1', 'pub-1')
bare.accept(ev('keepalive'))
assert.throws(() => bare.accept(done), /缺少 response.created/)
assert.throws(() => bare.accept(ev('response.created', { response: { model: 'other' } })), /模型不匹配/)
assert.throws(() => bare.accept(ev('error')), /上游流式错误/)
console.log('真实流量用量解析（含镜像字段）通过')
