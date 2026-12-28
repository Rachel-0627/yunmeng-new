/** 价格页三级分组与搜索：只整理展示，价格、模型和规格一个都不能少。 */
import assert from 'node:assert/strict'
import type { PublicPrice } from '../lib/pricing/catalog'
import type { PublicUnitPrice } from '../lib/pricing/unit-label'
import { officialTag } from '../lib/pricing/official-prices'
import { modelName, searchModels, specTable, vendorsOf, toPriceModels } from '../lib/pricing/price-groups'

const token = (modelId: string, displayName = modelId): PublicPrice => ({ modelId, displayName, category: '其他', version: 1, status: 'on_sale', prices: { input: '1.100000', output: '2', cacheRead: '0', cacheWrite: null } })
const unit = (modelId: string, kind: string, u: string, prices: Record<string, string>): PublicUnitPrice => ({ modelId, displayName: modelId, kind, unit: u, prices })
const rows = ['qwen4-max', 'kimi-k3', 'claude-opus-4-6', 'claude-fable-5', 'claude-fable-5-1', 'gpt-6.2-sol', 'gemini-4-neon', 'glm-5.4', 'deepseek-v4-pro', 'brand-new-model', 'hy3'].map(id => token(id))
const units = [
  unit('gpt-image-2-image2-1k', 'image', 'image', { '1K': '0.0406' }),
  unit('gpt-image-2.5', 'image', 'image', { '4K': '0.4022', '1K': '0.1676', '2K': '0.2682' }),
  unit('seedance-select-2.5', 'video', 'second', { '480p': '1', '720p': '2', '2160p': '4', '1080p': '3', '480p 有参考': '5', '720p 有参考': '6' }),
  unit('seed-audio-1.5', 'audio', 'second', { 标准: '0.013', 有参考: '0.077' }),
  unit('seed-tts-3.0', 'audio', 'kchar', { 标准: '0.1155' }),
]
const all = toPriceModels(rows, units), find = (id: string) => all.find(m => m.id === id)!

// 一个模型都不少，价格原样
assert.equal(all.length, rows.length + units.length)
for (const r of rows) assert.equal(find(r.modelId).token, r.prices)
for (const u of units) {
  const shown = find(u.modelId).spec!.rows.flatMap(r => r.prices).filter(p => p !== null)
  assert.deepEqual([...shown].sort(), Object.values(u.prices).sort(), u.modelId)
  assert.equal(find(u.modelId).spec!.count, Object.keys(u.prices).length)
}

// 厂商：固定顺序，只列有模型的；没认出来的归「其他」
assert.deepEqual(vendorsOf(all, 'text'), ['OpenAI', 'Claude', 'Gemini', 'DeepSeek', 'GLM', 'Kimi', 'Qwen', '腾讯混元', '其他'])
assert.deepEqual(vendorsOf(all, 'image'), ['OpenAI'])
assert.deepEqual(vendorsOf(all, 'video'), ['字节跳动'])
assert.deepEqual(vendorsOf([], 'text'), [])
assert.deepEqual(all.filter(m => m.vendor === '其他').map(m => m.id), ['brand-new-model'])

// 名称：后台填过的优先，否则由 ID 排版
assert.equal(modelName('claude-haiku-5-5', 'claude-haiku-5-5'), 'Claude Haiku 5-5')
assert.equal(modelName('gpt-image-2.5-flare', ''), 'GPT Image 2.5 Flare')
assert.equal(modelName('deepseek-v4.1-flash-1017-cheap', ''), 'DeepSeek V4.1 Flash 1017 Cheap')
assert.equal(modelName('seed-tts-3.0', 'Seed TTS 3.0'), 'Seed TTS 3.0')

// 规格：分辨率从低到高；带参考视频单独成列；没有多个规格的不造规格名；不认识的规格原样显示
assert.deepEqual(find('gpt-image-2.5').spec!.rows.map(r => r.label), ['1K', '2K', '4K'])
const bare = (rows: { label: string; prices: (string | null)[] }[]) => rows.map(({ label, prices }) => ({ label, prices }))
const video = find('seedance-select-2.5').spec!
assert.deepEqual(video.columns, ['不带参考视频', '带参考视频'])
assert.deepEqual(video.rows[0].variants, ['480p', '480p 有参考'])
assert.deepEqual(bare(video.rows), [{ label: '480p', prices: ['1', '5'] }, { label: '720p', prices: ['2', '6'] }, { label: '1080p', prices: ['3', null] }, { label: '2160p', prices: ['4', null] }])
assert.deepEqual(bare(find('seed-audio-1.5').spec!.rows), [{ label: '不带参考视频', prices: ['0.013'] }, { label: '带参考视频', prices: ['0.077'] }])
assert.deepEqual(find('seed-tts-3.0').spec, { unit: '千字符', count: 1, columns: [], rows: [{ label: '', prices: ['0.1155'], variants: ['标准'] }] })
assert.deepEqual(specTable('image', 'image', { '1024x1024 high': '1', low: '2' }).rows.map(r => r.label), ['1024x1024 high', 'low'])
assert.deepEqual(bare(specTable('video', 'second', { '720p 有参考': '1' }).rows), [{ label: '720p · 带参考视频', prices: ['1'] }])

// 搜索：名称、片段、ID、厂商（含中文和别名），忽略空格横线和点
const ids = (q: string) => searchModels(all, q).map(m => m.id)
assert.equal(ids('Claude Fable 5')[0], 'claude-fable-5')
assert.deepEqual(ids('opus 4.6'), ['claude-opus-4-6'])
assert.equal(ids('gpt-image-2-image2-1k')[0], 'gpt-image-2-image2-1k')
assert.deepEqual(ids('OpenAI').length, 3)
assert.deepEqual(ids('智谱'), ['glm-5.4'])
assert.deepEqual(ids('字节'), ['seedance-select-2.5', 'seed-audio-1.5', 'seed-tts-3.0'].sort((a, b) => all.indexOf(find(a)) - all.indexOf(find(b))))
assert.deepEqual(ids('  '), []); assert.deepEqual(ids('没有这个'), [])

// 比官方便宜多少：向下取整；差不多、更贵、没有官方价或没有价格的都不标
assert.equal(officialTag('claude-opus-5-5', 'input', '11.54'), 56)
assert.equal(officialTag('gemini-4-carbon', 'input', '27.15'), 'near'); assert.equal(officialTag('hy3', 'input', '4.818'), null)
assert.equal(officialTag('kimi-k3', 'input', '18'), 'near'); assert.equal(officialTag('kimi-k3', 'input', '21'), 'near'); assert.equal(officialTag('kimi-k3', 'input', '21.1'), null); assert.equal(officialTag('kimi-k3', 'input', '0'), null); assert.equal(officialTag('kimi-k3', 'input', '17.8'), 11)
assert.equal(officialTag('gpt-image-2.5', '1K', '0.1'), null); assert.equal(officialTag('kimi-k3', 'cacheWrite', '1'), null); assert.equal(officialTag('kimi-k3', 'input', null), null)
console.log('价格页分组、规格与搜索通过')
