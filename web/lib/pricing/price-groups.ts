/**
 * 价格页的三级分组：模型类型 → 厂商 → 模型（含规格）。纯函数，只整理展示，不改价格、模型 ID 和计费单位。
 * 新厂商：在 VENDORS 加一行；没认出来的一律归「其他」，不会丢。新规格：不认识的规格名原样显示。
 */
import type { CnyPrices } from './cny'
import type { PublicPrice } from './catalog'
import { unitLabel, type PublicUnitPrice } from './unit-label'

export const MODEL_TYPES = [
  { key: 'text', label: '文本模型' },
  { key: 'image', label: '图像模型' },
  { key: 'video', label: '视频模型' },
  { key: 'audio', label: '音频模型' },
] as const
export type ModelType = (typeof MODEL_TYPES)[number]['key']
export const typeLabel = (t: ModelType) => MODEL_TYPES.find(x => x.key === t)!.label

const OTHER = '其他'
/** tab=true 的在左侧单独成一项；其余归到「其他」，在里面按厂商分小组。alias 只用于搜索。 */
const VENDORS: { name: string; tab: boolean; test: RegExp; alias: string[] }[] = [
  { name: 'OpenAI', tab: true, test: /^(gpt|chatgpt|codex|o\d|image2|sora|dall-e|whisper)/, alias: ['GPT', 'ChatGPT'] },
  { name: 'Claude', tab: true, test: /^claude/, alias: ['Anthropic'] },
  { name: 'Gemini', tab: true, test: /^(gemini|veo|imagen|nano-banana)/, alias: ['Google', '谷歌'] },
  { name: 'DeepSeek', tab: true, test: /^deepseek/, alias: ['深度求索'] },
  { name: 'GLM', tab: true, test: /^(glm|chatglm|cogview|cogvideo)/, alias: ['智谱'] },
  { name: 'Kimi', tab: true, test: /^(kimi|moonshot)/, alias: ['月之暗面', 'Moonshot'] },
  { name: '字节跳动', tab: false, test: /^(seed|doubao)/, alias: ['豆包', 'ByteDance', 'Seedance'] },
  { name: 'Qwen', tab: false, test: /^(qwen|qwq|wan\d)/, alias: ['阿里', '通义千问', '万相'] },
  { name: 'MiniMax', tab: false, test: /^(minimax|hailuo)/, alias: ['海螺'] },
  { name: '小米 MiMo', tab: false, test: /^mimo/, alias: ['Xiaomi'] },
  { name: '腾讯混元', tab: false, test: /^(hy\d|hunyuan)/, alias: ['Tencent', 'Hunyuan'] },
  { name: 'Midjourney', tab: false, test: /^(mj_|midjourney)/, alias: [] },
]
const VENDOR_ORDER = [...VENDORS.map(v => v.name), OTHER]
const vendorOf = (id: string) => VENDORS.find(v => v.test.test(id.toLowerCase().split('/').at(-1) ?? ''))

const WORDS: Record<string, string> = { gpt: 'GPT', glm: 'GLM', deepseek: 'DeepSeek', minimax: 'MiniMax', mimo: 'MiMo', tts: 'TTS' }
/** ID 本身不适合直接读成名字的模型 */
const NAMES: Record<string, string> = { 'gpt-image-2-image2-1k': 'GPT Image 2' }
/** 后台填过显示名就用显示名；没填（显示名等于 ID）时把 ID 排成好读的样子，如 claude-haiku-5-5 → Claude Haiku 5-5。 */
export function modelName(id: string, displayName: string): string {
  if (displayName && displayName !== id) return displayName
  if (NAMES[id]) return NAMES[id]
  const parts = id.split('-')
  return parts.map((p, i) => {
    const sep = i === 0 ? '' : /^\d+$/.test(p) && /^\d+$/.test(parts[i - 1]) ? '-' : ' '
    return sep + (WORDS[p] ?? p.charAt(0).toUpperCase() + p.slice(1))
  }).join('')
}

/** 规格表。columns 为空：每行一个价格；有值：同一档规格按「不带 / 带参考视频」分列。label 为空：只有一个价格，不显示规格名。 */
export type SpecTable = { unit: string; count: number; columns: string[]; rows: { label: string; prices: (string | null)[] }[] }

const REF = /\s*有参考$/, PLAIN = '标准'
/** 分辨率从低到高；认不出的排在后面，保持原来的先后 */
function specRank(label: string) {
  const m = /^(\d+(?:\.\d+)?)\s*(k|p)$/i.exec(label)
  return m ? Number(m[1]) * (m[2].toLowerCase() === 'k' ? 1000 : 1) : Number.MAX_SAFE_INTEGER
}
export function specTable(kind: string, unit: string, prices: Record<string, string>): SpecTable {
  const all = Object.entries(prices), base = { unit: unitLabel(unit), count: all.length }
  if (all.length === 1 && all[0][0] === PLAIN) return { ...base, columns: [], rows: [{ label: '', prices: [all[0][1]] }] }
  const what = kind === 'image' ? '参考' : '参考视频', cols = ['不带' + what, '带' + what]
  const specs = all.map(([variant, price]) => ({ ref: REF.test(variant), label: variant.replace(REF, '') || PLAIN, price }))
  const labels = [...new Set(specs.map(s => s.label))].sort((a, b) => specRank(a) - specRank(b))
  const hasRef = specs.some(s => s.ref), at = (label: string, ref: boolean) => specs.find(s => s.label === label && s.ref === ref)?.price ?? null
  if (hasRef && labels.length > 1 && specs.some(s => !s.ref)) return { ...base, columns: cols, rows: labels.map(l => ({ label: l, prices: [at(l, false), at(l, true)] })) }
  const rows = labels.flatMap(l => [false, true].flatMap(ref => {
    const price = at(l, ref)
    if (price === null) return []
    return [{ label: !hasRef ? l : l === PLAIN ? cols[+ref] : `${l} · ${cols[+ref]}`, prices: [price] }]
  }))
  return { ...base, columns: [], rows }
}

export type PriceModel = {
  id: string; name: string; type: ModelType
  /** 左侧导航归到哪一项 */
  tab: string
  /** 实际厂商；认不出时为「其他」 */
  vendor: string
  preview: boolean
  token: CnyPrices | null
  spec: SpecTable | null
  search: string
}
const isType = (k: string): k is ModelType => MODEL_TYPES.some(t => t.key === k)
const squash = (s: string) => s.toLowerCase().replace(/[\s\-_.·/:]+/g, '')

export function toPriceModels(rows: PublicPrice[], units: PublicUnitPrice[]): PriceModel[] {
  const make = (id: string, displayName: string, type: ModelType, rest: Pick<PriceModel, 'preview' | 'token' | 'spec'>): PriceModel => {
    const v = vendorOf(id), name = modelName(id, displayName), vendor = v?.name ?? OTHER
    return { id, name, type, vendor, tab: v?.tab ? v.name : OTHER, ...rest, search: [name, id, vendor, ...(v?.alias ?? [])].map(squash).join('|') }
  }
  const out = [
    ...rows.map(r => make(r.modelId, r.displayName, 'text', { preview: r.status !== 'on_sale', token: r.prices, spec: null })),
    ...units.flatMap(u => isType(u.kind) ? [make(u.modelId, u.displayName, u.kind, { preview: false, token: null, spec: specTable(u.kind, u.unit, u.prices) })] : []),
  ]
  // 按字符编码比较，服务器和浏览器排出来一致
  return out.sort((a, b) => VENDOR_ORDER.indexOf(a.vendor) - VENDOR_ORDER.indexOf(b.vendor) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}
/** 某一类型下实际有模型的厂商，按固定顺序，「其他」在最后。 */
export const tabsOf = (models: PriceModel[], type: ModelType): string[] => [...new Set(models.filter(m => m.type === type).map(m => m.tab))]

/** 忽略大小写、空格、横线和点；多个词都要命中。名称或 ID 完全一致的排最前，其次是开头一致的。 */
export function searchModels(models: PriceModel[], query: string): PriceModel[] {
  const words = query.trim().split(/\s+/).map(squash).filter(Boolean), whole = squash(query)
  if (!words.length) return []
  const score = (m: PriceModel) => {
    const own = [squash(m.name), squash(m.id)]
    return own.includes(whole) ? 0 : own.some(s => s.startsWith(whole)) ? 1 : own.some(s => s.includes(whole)) ? 2 : 3
  }
  return models.filter(m => words.every(w => m.search.includes(w))).map(m => ({ m, s: score(m) })).sort((a, b) => a.s - b.s).map(x => x.m)
}
