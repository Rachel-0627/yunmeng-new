/**
 * 三档价格：标准售价由后台定价维护；代理价、渠道价按「标准售价 + 进货价」实时算出，不单独存。
 *   代理价 = 标准售价 × 80%，但不低于进货价 × 1.2
 *   渠道价 = 标准售价 × 70%，但不低于进货价 × 1.1
 * 两者都不会高于上一档。标准售价或进货价一改，三档自动跟着变，不会出现漏改后亏本卖。
 * 全部用整数（百万分之一元）计算，除不尽时向上取。
 */
import { normalizePrices, normalizeRate, type CnyPrices, type PriceSnapshot } from './cny'

export type Tier = 'standard' | 'agent' | 'channel'
export const TIER_LABEL: Record<Tier, string> = { standard: '标准售价', agent: '代理价', channel: '渠道价' }
/** 给用户看的会员等级名称 */
export const MEMBER_LABEL: Record<Tier, string> = { standard: '标准会员', agent: '高级会员', channel: '企业合作' }
const RULES = { agent: { pct: 80, floorPct: 120 }, channel: { pct: 70, floorPct: 110 } } as const

/** 三档价格与邀请返佣的总开关；关闭时所有人按标准售价，不产生佣金，页面不显示入口。 */
export const partnerEnabled = () => process.env.YUNMENG_REFERRAL === 'on'
/** 用户当前实际适用的档位。 */
export function effectiveTier(user: { priceTier: string }): Tier {
  return partnerEnabled() && (user.priceTier === 'agent' || user.priceTier === 'channel') ? user.priceTier : 'standard'
}

const scaled = (v: string) => BigInt(normalizeRate(v).replace('.', ''))
const unscaled = (v: bigint) => { const s = v.toString().padStart(7, '0'); return s.slice(0, -6) + '.' + s.slice(-6) }
const part = (v: bigint, pct: number) => (v * BigInt(pct) + BigInt(99)) / BigInt(100)
const max = (a: bigint, b: bigint) => (a > b ? a : b), min = (a: bigint, b: bigint) => (a < b ? a : b)

/** 单个费率在某一档的价格；进货价未知时不打折。 */
export function tierRate(standard: string, cost: string | null | undefined, tier: Tier): string {
  const s = scaled(standard)
  if (tier === 'standard' || cost === null || cost === undefined) return unscaled(s)
  const c = scaled(cost)
  const at = (t: 'agent' | 'channel') => max(part(s, RULES[t].pct), part(c, RULES[t].floorPct))
  const agent = min(s, at('agent'))
  return unscaled(tier === 'agent' ? agent : min(agent, at('channel')))
}
export function tierPrices(standard: CnyPrices, cost: CnyPrices, tier: Tier): CnyPrices {
  const p = normalizePrices(standard)
  return {
    input: tierRate(p.input, cost.input, tier), output: tierRate(p.output, cost.output, tier),
    cacheRead: p.cacheRead === null ? null : tierRate(p.cacheRead, cost.cacheRead, tier),
    cacheWrite: p.cacheWrite === null ? null : tierRate(p.cacheWrite, cost.cacheWrite, tier),
  }
}
/** 按张/按秒模型：每个规格各算各的。 */
export function tierUnitPrices(standard: Record<string, string>, costs: Record<string, string> | null, tier: Tier): Record<string, string> {
  return Object.fromEntries(Object.entries(standard).map(([k, v]) => [k, tier === 'standard' ? v : tierRate(v, costs?.[k], tier)]))
}
/** 把标准价快照换成某一档的快照；标准档原样返回，历史数据格式不变。 */
export function tierSnapshot(snapshot: PriceSnapshot, tier: Tier): PriceSnapshot {
  if (tier === 'standard') return snapshot
  return { ...snapshot, tier, standard: snapshot.prices, prices: tierPrices(snapshot.prices, snapshot.cost, tier) }
}
