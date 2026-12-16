/** 真实流量用量解析：镜像字段（两套字段名数值一致）可接受，不一致或缺失仍拒绝。 */
import assert from 'node:assert/strict'
import { chatUsage, responsesUsage, anthropicUsage } from '../lib/gateway/live-meter'
assert.deepEqual(chatUsage({ prompt_tokens: 100, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 40 } }), { input: 60, cacheRead: 40, cacheWrite: 0, output: 7 })
// new-api 中转站会同时给 prompt_tokens 与 input_tokens
assert.deepEqual(chatUsage({ prompt_tokens: 3566, completion_tokens: 5, input_tokens: 3566, output_tokens: 5, input_tokens_details: null, prompt_tokens_details: { cached_tokens: 3563 }, claude_cache_creation_5_m_tokens: 0 }), { input: 3, cacheRead: 3563, cacheWrite: 0, output: 5 })
for (const u of [{ prompt_tokens: 10, completion_tokens: 1, input_tokens: 11 }, { prompt_tokens: 10, completion_tokens: 1, output_tokens: 0 }, { prompt_tokens: 10, completion_tokens: 1, cache_creation_input_tokens: 3 }, { prompt_tokens: 10, completion_tokens: 1, cache_read_input_tokens: 2 }, { input_tokens: 10, output_tokens: 1 }])
  assert.throws(() => chatUsage(u), JSON.stringify(u))
assert.deepEqual(responsesUsage({ input_tokens: 50, output_tokens: 3, prompt_tokens: 50, completion_tokens: 3, input_tokens_details: { cached_tokens: 10 } }), { input: 40, cacheRead: 10, cacheWrite: 0, output: 3 })
assert.throws(() => responsesUsage({ input_tokens: 50, output_tokens: 3, prompt_tokens: 49 }))
assert.throws(() => anthropicUsage({ input_tokens: 5, output_tokens: 1, prompt_tokens: 5 }))
console.log('真实流量用量解析（含镜像字段）通过')
