/** 展示用：某一档用户看到的价格，以及后台三档对照表。实际扣费见 gateway/budget.ts 与 billing/unit.ts。 */
import { desc, eq } from 'drizzle-orm'
import { db } from '../db'
import { models, modelRoutes, modelPublishChecks } from '../db/schema'
import { unitModels } from '../db/schema-unit'
import { LIVE_KINDS } from '../billing/unit'
import { normalizeRate } from './cny'
import { readCnyPrices } from './cny-store'
import { tierPrices, tierRate, tierUnitPrices, type Tier } from './tiers'
import { allRates } from './member-prices'
import { TOKEN_LABEL } from './member-types'
import type { MemberRate } from './member-types'
import type { PriceCategory } from '../partner/commission-rate'
import type { CnyPrices } from './cny'
import type { PublicPrice } from './catalog'
import type { PublicUnitPrice } from './unit-label'

/** 在售 Token 模型的进货价。同一模型有多条线路时，每一项取最贵的，展示价不会低于实际扣费。 */
export async function liveCosts() {
  const rows = await db.select({ modelId: models.modelId, costs: modelPublishChecks.costs }).from(modelRoutes)
    .innerJoin(models, eq(models.id, modelRoutes.modelRowId))
    .innerJoin(modelPublishChecks, eq(modelPublishChecks.id, modelRoutes.checkId))
    .where(eq(modelRoutes.status, 'live'))
  const high = (a: string | null, b: string | null) => (a === null ? b : b === null ? a : Number(a) >= Number(b) ? a : b)
  const out = new Map<string, CnyPrices>()
  for (const { modelId, costs: c } of rows) {
    const p = out.get(modelId)
    out.set(modelId, p ? { input: high(p.input, c.input)!, output: high(p.output, c.output)!, cacheRead: high(p.cacheRead, c.cacheRead), cacheWrite: high(p.cacheWrite, c.cacheWrite) } : c)
  }
  return out
}
export async function pricesForTier(rows: PublicPrice[], units: PublicUnitPrice[], tier: Tier): Promise<[PublicPrice[], PublicUnitPrice[]]> {
  if (tier === 'standard') return [rows, units]
  const [costs, rates] = await Promise.all([liveCosts(), allRates()])
  const unitCosts = new Map((await db.select({ id: unitModels.modelId, costs: unitModels.costs }).from(unitModels)).map(r => [r.id, r.costs ?? null]))
  return [
    rows.map(r => { const c = costs.get(r.modelId); return c ? { ...r, prices: tierPrices(r.prices, c, rates.get(r.modelId) ?? {}, tier) } : r }),
    units.map(u => ({ ...u, prices: tierUnitPrices(u.prices, unitCosts.get(u.modelId) ?? null, rates.get(u.modelId) ?? {}, tier) })),
  ]
}

export const UNIT_NAME: Record<string, string> = { image: '张', second: '秒', request: '条', kchar: '千字符' }
export const TOKEN_KEYS = ['input', 'output', 'cacheRead', 'cacheWrite'] as const
/** 没上架的 Token 模型还没有正在用的线路，进货价取绑定草稿里填的，没有就取最近一次上架核对的。 */
async function draftCosts() {
  const out = new Map<string, CnyPrices>()
  for (const { modelId, costs } of await db.select({ modelId: models.modelId, costs: modelPublishChecks.costs }).from(modelPublishChecks).innerJoin(models, eq(models.id, modelPublishChecks.modelRowId)).orderBy(desc(modelPublishChecks.createdAt))) if (!out.has(modelId)) out.set(modelId, costs)
  for (const { modelId, config } of await db.select({ modelId: models.modelId, config: modelRoutes.config }).from(modelRoutes).innerJoin(models, eq(models.id, modelRoutes.modelRowId)).orderBy(modelRoutes.updatedAt)) if (config.costs) out.set(modelId, config.costs)
  return out
}
export type SiteModel = { kind: 'token' | 'unit'; category: PriceCategory; unit: string; live: boolean; /** standard 为空：还没定过价 */ specs: Map<string, { standard: string | null; cost: string | null }> }
/** 网站上的模型和每个规格的标准价、进货价。默认只要在售的；all = 连没上架的一起。 */
export async function siteModels(all = false): Promise<Map<string, SiteModel>> {
  const out = new Map<string, SiteModel>(), rate = (v: string | null | undefined) => v ? normalizeRate(v) : null
  const [live, draft] = await Promise.all([liveCosts(), all ? draftCosts() : new Map<string, CnyPrices>()])
  for (const m of await db.select().from(models).orderBy(models.modelId)) {
    const active = m.status === 'active', p = readCnyPrices(m), c = active ? live.get(m.modelId) : draft.get(m.modelId)
    if (active ? !p : !all) continue
    // 定过价的只列有价格的计费项；没定过价的四项都列出来
    out.set(m.modelId, { kind: 'token', category: 'text', unit: '百万 token', live: active, specs: new Map(TOKEN_KEYS.filter(k => !p || p[k] !== null).map(k => [k, { standard: p?.[k] ?? null, cost: rate(c?.[k]) }])) })
  }
  for (const u of await db.select().from(unitModels).orderBy(unitModels.modelId)) {
    const known = LIVE_KINDS.has(u.kind), active = u.status === 'live'
    if (active ? !known && !all : !all) continue
    out.set(u.modelId, { kind: 'unit', category: known ? u.kind as PriceCategory : 'other', unit: UNIT_NAME[u.unit] ?? u.unit, live: active, specs: new Map(Object.entries(u.prices).map(([k, v]) => [k, { standard: normalizeRate(v), cost: rate(u.costs?.[k]) }])) })
  }
  return out
}

export type TierRow = { modelId: string; variant: string; category: PriceCategory; live: boolean; /** 后台存的会员价原值；没设置过为空 */ member: MemberRate | null; item: string; cost: string | null; standard: string | null; /** 实际收费用的价格，没定价为空 */ agent: string | null; channel: string | null; /** 导入会员价之后又单独改过标准价 */ stale: boolean }
/** 后台对照表：所有模型（含没上架的）的进货价、三档价格和佣金比例。在售的排前面。 */
export async function listTierRows(): Promise<TierRow[]> {
  const [site, rates] = await Promise.all([siteModels(true), allRates()])
  return [...site].sort(([, a], [, b]) => Number(b.live) - Number(a.live)).flatMap(([modelId, m]) => [...m.specs].map(([variant, { standard, cost }]) => {
    const member = rates.get(modelId)?.[variant], tier = (t: Tier) => standard === null ? null : tierRate(standard, cost, member, t)
    return { modelId, variant, category: m.category, live: m.live, member: member ?? null, item: (m.kind === 'token' ? TOKEN_LABEL[variant] : variant) + ' / ' + m.unit, cost, standard, agent: tier('agent'), channel: tier('channel'), stale: !!member && Number(member.standard) !== Number(standard) }
  }))
}
