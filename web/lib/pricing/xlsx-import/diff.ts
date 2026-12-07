/**
 * 表格 vs 数据库 → 导入预览。只做比对,不写库。
 *
 * 每一行分成:新增 / 改价 / 不变 / 拦下(写不进去,附原因)。
 * 另外列出「库里在售、表里没有」的模型 —— 只提示,不自动下架。
 *
 * ⚠️ 不 import registry/calculate:它们会连数据库,而这里要能被校验脚本离线调用。
 *    毛利在人民币口径下直接算(售价和进货价都是 ¥),不需要汇率。
 */
import { createHash } from 'node:crypto'
import type { ModelRow } from '../../db/schema-models'
import { UPSTREAM_GROUPS, type TokenPrices, type UpstreamGroup } from '../types'
import type { SheetRow } from './parse'

/** 与 loss-guard.ts 的 MIN_WORST_MARGIN_PCT 保持一致 */
const MIN_MARGIN_PCT = 5

export type ChannelState = 'ok' | 'missing' | 'unknown'
export type PreviewItem = {
  line: number
  modelId: string
  kind: 'new' | 'update' | 'same' | 'blocked'
  group: string
  old: TokenPrices | null
  next: TokenPrices
  /** new-api 渠道里有没有这个模型 */
  channel: ChannelState
  /** 降级到最贵上游档时的毛利(%),没有进货价为 null */
  worstMarginPct: number | null
  notes: string[]
}
export type Preview = { items: PreviewItem[]; missingInSheet: string[]; fingerprint: string }

/** 段落标题 / 模型名前缀 → 产品分组 */
function inferGroup(section: string, modelId: string): string {
  const s = `${section} ${modelId}`.toLowerCase()
  if (/claude|anthropic/.test(s)) return 'claude'
  if (/gpt|openai|codex/.test(s)) return 'codex'
  if (/gemini|google/.test(s)) return 'gemini'
  if (section.includes('国产')) return 'cn'
  return ''
}

function sellOf(r: ModelRow): TokenPrices | null {
  const { sellInputCny: i, sellOutputCny: o, sellCacheReadCny: cr, sellCacheWriteCny: cw } = r
  if (i == null || o == null || cr == null || cw == null) return null
  return { input: i, output: o, cacheRead: cr, cacheWrite: cw }
}

const samePrices = (a: TokenPrices, b: TokenPrices) =>
  a.input === b.input && a.output === b.output && a.cacheRead === b.cacheRead && a.cacheWrite === b.cacheWrite

/** 最坏毛利:按降级链最后一档(最贵)的进货价,输入和输出取较低的那个 */
function worstMargin(sell: TokenPrices, cost?: Partial<Record<UpstreamGroup, TokenPrices>>): number | null {
  const chain = UPSTREAM_GROUPS.filter((g) => cost?.[g] != null)
  const c = chain.length ? cost![chain[chain.length - 1]] : undefined
  if (!c) return null
  const pct = (s: number, k: number) => (s > 0 ? ((s - k) / s) * 100 : k > 0 ? -100 : 100)
  return Math.min(pct(sell.input, c.input), pct(sell.output, c.output))
}

export function buildPreview(
  rows: SheetRow[],
  dbRows: ModelRow[],
  groupIds: Set<string>,
  channelModels: Set<string> | null,
): Preview {
  const byId = new Map(dbRows.map((r) => [r.modelId, r]))
  const items = rows.map((row): PreviewItem => {
    const existing = byId.get(row.modelId)
    const group = existing?.productGroup ?? inferGroup(row.section, row.modelId)
    const old = existing ? sellOf(existing) : null
    const channel: ChannelState = channelModels == null ? 'unknown' : channelModels.has(row.modelId) ? 'ok' : 'missing'
    const worst = worstMargin(row.prices, existing?.upstreamCny)
    const item: PreviewItem = {
      line: row.line, modelId: row.modelId, group, old, next: row.prices, channel,
      worstMarginPct: worst, notes: [],
      kind: !existing ? 'new' : old && samePrices(old, row.prices) ? 'same' : 'update',
    }
    if (!group || !groupIds.has(group)) {
      item.kind = 'blocked'
      item.notes.push(`产品分组「${group || '无法判断'}」不存在,请先在「产品分组」页新建`)
    } else if (worst !== null && worst < MIN_MARGIN_PCT) {
      item.kind = 'blocked'
      item.notes.push(`降级到最贵上游档时毛利只有 ${worst.toFixed(1)}%,会赔钱`)
    }
    if (worst === null) item.notes.push('没录进货价,算不了毛利')
    if (existing && existing.status !== 'active') item.notes.push('该模型已下架,导入只改价,不会重新上架')
    if (channel === 'missing') item.notes.push('new-api 渠道里没有这个模型,导入后调用会失败')
    return item
  })

  const inSheet = new Set(rows.map((r) => r.modelId))
  const missingInSheet = dbRows
    .filter((r) => r.status === 'active' && !inSheet.has(r.modelId))
    .map((r) => r.modelId)
    .sort()

  return { items, missingInSheet, fingerprint: fingerprintOf(items) }
}

/** 要写库的那部分内容的指纹。确认时重算一遍,对不上说明表或库在中途变了 */
export function fingerprintOf(items: PreviewItem[]): string {
  const writable = items
    .filter((i) => i.kind === 'new' || i.kind === 'update')
    .map((i) => [i.modelId, i.kind, i.group, i.next])
  return createHash('sha256').update(JSON.stringify(writable)).digest('hex').slice(0, 16)
}
