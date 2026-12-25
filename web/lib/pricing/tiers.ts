/**
 * 三档价格。标准会员价就是模型自身的售价；高级会员价、企业合作价和佣金比例按规格存在 member_prices 表，
 * 由后台「会员价格」导入（lib/pricing/member-import.ts），代码里不写任何价格或折扣。
 *
 * 收费时的保护：会员价不会高于标准价；进货价涨到会员价以上时按进货价收，不亏本卖。
 * 某个规格没有会员价时按标准价收；没有企业价时按高级会员价收。
 */
import { normalizePrices, normalizeRate, type CnyPrices, type PriceSnapshot } from './cny'
import type { MemberRate } from './member-types'

export type Tier = 'standard' | 'agent' | 'channel'
/** 会员等级名称 */
export const MEMBER_LABEL: Record<Tier, string> = { standard: '标准会员', agent: '高级会员', channel: '企业合作' }
/** 一个模型各规格的会员价 */
export type ModelRates = Record<string, MemberRate>

/** 会员价格与邀请返佣的总开关；关闭时所有人按标准价，不产生佣金，页面不显示入口。 */
export const partnerEnabled = () => process.env.YUNMENG_REFERRAL === 'on'
/** 用户当前实际适用的档位。 */
export function effectiveTier(user: { priceTier: string }): Tier {
  return partnerEnabled() && (user.priceTier === 'agent' || user.priceTier === 'channel') ? user.priceTier : 'standard'
}

const scaled = (v: string) => BigInt(normalizeRate(v).replace('.', ''))
/** 单个规格在某一档的价格。 */
export function tierRate(standard: string, cost: string | null | undefined, rate: MemberRate | undefined, tier: Tier): string {
  const base = normalizeRate(standard)
  if (tier === 'standard' || !rate) return base
  let price = normalizeRate(tier === 'agent' ? rate.agent : rate.channel ?? rate.agent)
  if (cost && scaled(cost) > scaled(price)) price = normalizeRate(cost)
  return scaled(price) > scaled(base) ? base : price
}
export function tierPrices(standard: CnyPrices, cost: CnyPrices, rates: ModelRates, tier: Tier): CnyPrices {
  const p = normalizePrices(standard)
  return {
    input: tierRate(p.input, cost.input, rates.input, tier), output: tierRate(p.output, cost.output, rates.output, tier),
    cacheRead: p.cacheRead === null ? null : tierRate(p.cacheRead, cost.cacheRead, rates.cacheRead, tier),
    cacheWrite: p.cacheWrite === null ? null : tierRate(p.cacheWrite, cost.cacheWrite, rates.cacheWrite, tier),
  }
}
/** 按张/按秒模型：每个规格各算各的。 */
export function tierUnitPrices(standard: Record<string, string>, costs: Record<string, string> | null, rates: ModelRates, tier: Tier): Record<string, string> {
  return Object.fromEntries(Object.entries(standard).map(([k, v]) => [k, tier === 'standard' ? v : tierRate(v, costs?.[k], rates[k], tier)]))
}
/** 把标准价快照换成某一档的快照；标准档原样返回，历史数据格式不变。 */
export function tierSnapshot(snapshot: PriceSnapshot, rates: ModelRates, tier: Tier): PriceSnapshot {
  if (tier === 'standard') return snapshot
  return { ...snapshot, tier, standard: snapshot.prices, prices: tierPrices(snapshot.prices, snapshot.cost, rates, tier) }
}
