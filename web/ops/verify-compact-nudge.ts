/** Codex 对话快满时先压缩、压缩不了就提醒。运行：npx tsx ops/verify-compact-nudge.ts */
import assert from 'node:assert/strict'
import { codexRequest, fullReply, noteCompacted, noticeFrame, NOTICE, nudgeSession, reportFull, shouldCompact, takeNotice, withoutNotices } from '../lib/gateway/compact-nudge'

const MB = 1024 * 1024, LIMIT = 272_000
const size = (mb: number, tokens = 10_000, images = 5) => ({ received: mb * MB, images, tokens })

// 只对 Codex 生效
const h = (v?: string) => new Headers(v ? { 'x-codex-turn-metadata': v } : {})
assert.equal(codexRequest(h()), null); assert.equal(codexRequest(h('x')), null)
assert.equal(codexRequest(h('{"request_kind":"turn"}')), 'turn'); assert.equal(codexRequest(h('{"request_kind":"compaction"}')), 'compaction')
assert.equal(codexRequest(h('{"request_kind":"memory"}')), 'other')
assert.equal(nudgeSession('k', {}), null)
assert.notEqual(nudgeSession('k', { prompt_cache_key: 'a' }), nudgeSession('k2', { prompt_cache_key: 'a' }))

// 三种快满：体积、图片数、长度
assert.equal(shouldCompact('a', size(5), LIMIT), false)
assert.equal(shouldCompact('a', size(13), LIMIT), true)
assert.equal(shouldCompact('b', size(1, 10_000, 81), LIMIT), true)
assert.equal(shouldCompact('c', size(1, 250_000), LIMIT), true)
assert.equal(shouldCompact('c1', size(1, 250_000), 500_000), true)
assert.equal(shouldCompact('c3', size(1, 190_000), 200_000), true)
assert.equal(shouldCompact('c2', size(1, 240_000), LIMIT), false)

// 压缩有效：回到正常，不提醒
noteCompacted('a'); assert.equal(shouldCompact('a', size(1), LIMIT), false); assert.equal(takeNotice('a'), null)
// 压缩后还是很大：不再每句都压缩，提醒一次；再涨四分之一才再试
shouldCompact('d', size(13), LIMIT); noteCompacted('d')
assert.equal(shouldCompact('d', size(13), LIMIT), false)
assert.match(takeNotice('d')!, /新建对话/); assert.equal(takeNotice('d'), null)
assert.equal(shouldCompact('d', size(14), LIMIT), false); assert.equal(takeNotice('d'), null)
assert.equal(shouldCompact('d', size(17), LIMIT), true)
// 一直没压缩：第 3 次提醒，之后每 5 次一次
const reminded = Array.from({ length: 13 }, () => { shouldCompact('e', size(13), LIMIT); return takeNotice('e') !== null })
assert.deepEqual(reminded.flatMap((x, i) => x ? [i + 1] : []), [3, 8, 13])

// 提醒不发给上游；模型自己的话不动
const own = { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '好的' }] }
const notice = JSON.parse(noticeFrame(NOTICE + 'x').data).item
assert.deepEqual(withoutNotices({ model: 'm', input: [own, notice, { type: 'message', role: 'user', content: [{ type: 'input_text', text: NOTICE }] }] }).input, [own, { type: 'message', role: 'user', content: [{ type: 'input_text', text: NOTICE }] }])

// 报满只改用量，不改内容
const done = { event: 'response.completed', data: JSON.stringify({ type: 'response.completed', response: { id: 'r', output: [own], usage: { input_tokens: 5, input_tokens_details: { cached_tokens: 3 }, output_tokens: 7, total_tokens: 12 } } }) }
const full = JSON.parse(reportFull(done).data).response
assert.equal(full.usage.total_tokens, 1_000_007); assert.equal(full.usage.output_tokens, 7); assert.deepEqual(full.output, [own])
const other = { event: 'response.incomplete', data: '{}' }
assert.equal(reportFull(other), other)
assert.deepEqual(fullReply('m', 'r').map(f => f.event), ['response.created', 'response.output_item.done', 'response.completed'])
console.log('verify-compact-nudge 通过')
