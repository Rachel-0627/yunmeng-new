/**
 * 表格导入离线校验 —— 不连数据库、不连 new-api。
 *   npm run verify:import -- <价格表.xlsx 路径>
 *
 * 1. 用真表跑一遍读表,打印读到的模型
 * 2. 用造的数据库行验证比对规则:新增 / 改价 / 不变 / 分组不存在拦下 / 赔本拦下 / 渠道缺失提醒
 * 3. 用造的坏表验证非法输入会被友好拒绝
 */
import { parsePriceWorkbook, parseSheetData } from '../lib/pricing/xlsx-import/parse'
import { buildPreview } from '../lib/pricing/xlsx-import/diff'
import type { ModelRow } from '../lib/db/schema-models'

let failed = 0
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` —— ${detail}` : ''}`)
  if (!ok) failed++
}

const fakeRow = (over: Partial<ModelRow>): ModelRow => ({
  id: '00000000-0000-0000-0000-000000000000', modelId: 'x', upstreamId: 'x', productGroup: 'claude',
  displayName: 'x', blurb: '', contextWindow: 200_000, recommended: false, legacy: false,
  status: 'active', sortOrder: 0, listInput: 0, listOutput: 0, listCacheRead: 0, listCacheWrite: 0,
  sellInputCny: null, sellOutputCny: null, sellCacheReadCny: null, sellCacheWriteCny: null,
  listPriceTiers: null, upstreamCny: {}, ratioOverride: null, pricesVerifiedAt: null,
  createdAt: new Date(), updatedAt: new Date(), ...over,
})

async function main() {
  const path = process.argv[2]
  if (!path) throw new Error('用法:npm run verify:import -- <价格表.xlsx>')
  const { readFile } = await import('node:fs/promises')
  const { rows, errors } = await parsePriceWorkbook(await readFile(path))

  console.log(`\n读到 ${rows.length} 个模型:`)
  for (const r of rows) console.log(`  [${r.section}] ${r.modelId}  ${Object.values(r.prices).join(' / ')}`)
  check('真表没有读表错误', errors.length === 0, errors.join(';'))
  check('真表读到 16 个文本模型', rows.length === 16, String(rows.length))
  check('浮点尾巴被去掉(opus-5-5 输入 = 8.8)', rows.find((r) => r.modelId === 'claude-opus-5-5')?.prices.input === 8.8)
  check('「—」当 0 元(gemini-4-neon 缓存写 = 0)', rows.find((r) => r.modelId === 'gemini-4-neon')?.prices.cacheWrite === 0)
  check('没有混进生图模型', !rows.some((r) => r.modelId.startsWith('gpt-image')))

  // ── 比对规则 ──
  const db = [
    fakeRow({ modelId: 'claude-opus-5-5', sellInputCny: 8.8, sellOutputCny: 44, sellCacheReadCny: 0.44, sellCacheWriteCny: 11 }),
    fakeRow({ modelId: 'claude-opus-5', sellInputCny: 10, sellOutputCny: 55, sellCacheReadCny: 1.1, sellCacheWriteCny: 13.75 }),
    // 进货价比售价还高 → 必须拦下
    fakeRow({ modelId: 'claude-sonnet-5-5', upstreamCny: { vip: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6 } } }),
    fakeRow({ modelId: 'old-model' }),
  ]
  const channels = new Set(['claude-opus-5-5', 'claude-opus-5'])
  const p = buildPreview(rows, db, new Set(['claude', 'codex']), channels)
  const kind = (id: string) => p.items.find((i) => i.modelId === id)?.kind
  check('价格没变 → 不变', kind('claude-opus-5-5') === 'same')
  check('价格变了 → 改价', kind('claude-opus-5') === 'update')
  check('赔本 → 拦下', kind('claude-sonnet-5-5') === 'blocked')
  check('新模型 → 新增', kind('claude-fable-5') === 'new')
  check('GPT 段自动归到 codex', p.items.find((i) => i.modelId === 'gpt-6-astra')?.group === 'codex')
  check('分组不存在 → 拦下', kind('gemini-4-neon') === 'blocked')
  check('渠道里没有 → 有提醒', p.items.find((i) => i.modelId === 'claude-fable-5')?.channel === 'missing')
  check('表里没有的在售模型被列出', p.missingInSheet.includes('old-model'))
  const p2 = buildPreview(rows, db, new Set(['claude', 'codex']), channels)
  check('同样的输入指纹相同', p.fingerprint === p2.fingerprint)

  // ── 非法输入 ──
  const H = ['模型', '输入', '输出', '缓存读取', '缓存写入']
  check('没有表头 → 报错', parseSheetData([['随便', 1]]).errors.length === 1)
  const bad = parseSheetData([H, ['a b c', 1, 2, 3, 4], ['m1', 'abc', 2, 3, 4], ['m2', -1, 2, 3, 4], ['m3', 1, 2, 3, 4], ['m3', 1, 2, 3, 4]])
  check('非法模型名 / 非数字 / 负数 / 重复 都被拦下', bad.errors.length === 4 && bad.rows.length === 1, bad.errors.join(';'))

  console.log(failed ? `\n${failed} 项失败` : '\n全部通过')
  process.exit(failed ? 1 : 0)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
