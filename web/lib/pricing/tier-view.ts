/** 展示用：某一档用户看到的价格，以及后台三档对照表。实际扣费见 gateway/budget.ts 与 billing/unit.ts。 */
import { eq } from 'drizzle-orm'
import { db } from '../db'
import { models, modelRoutes, modelPublishChecks } from '../db/schema'
import { unitModels } from '../db/schema-unit'
import { LIVE_KINDS } from '../billing/unit'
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

export type TierRow = { modelId: string; variant: string; category: PriceCategory; /** 后台存的会员价原值；没设置过为空 */ member: MemberRate | null; item: string; cost: string | null; standard: string; agent: string; channel: string; standardBps: number | null; agentBps: number | null; /** 导入会员价之后又单独改过标准价 */ stale: boolean; noChannel: boolean }
export const UNIT_NAME: Record<string, string> = { image: '张', second: '秒', request: '条', kchar: '千字符' }
/** 后台对照表：所有在售模型的进货价、三档价格和佣金比例。 */
export async function listTierRows(): Promise<TierRow[]> {
  const [costs, rates] = await Promise.all([liveCosts(), allRates()]), out: TierRow[] = []
  const row = (category: PriceCategory, modelId: string, variant: string, item: string, standard: string, cost: string | null) => {
    const r = rates.get(modelId)?.[variant]
    out.push({ modelId, variant, category, member: r ?? null, item, cost, standard, agent: tierRate(standard, cost, r, 'agent'), channel: tierRate(standard, cost, r, 'channel'), standardBps: r?.standardBps ?? null, agentBps: r?.agentBps ?? null, stale: !!r && Number(r.standard) !== Number(standard), noChannel: !!r && r.channel === null })
  }
  for (const m of await db.select().from(models).where(eq(models.status, 'active')).orderBy(models.modelId)) {
    const p = readCnyPrices(m), c = costs.get(m.modelId)
    if (!p) continue
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite'] as const) if (p[k] !== null) row('text', m.modelId, k, TOKEN_LABEL[k] + ' / 百万 token', p[k]!, c?.[k] ?? null)
  }
  for (const u of await db.select().from(unitModels).where(eq(unitModels.status, 'live')).orderBy(unitModels.modelId)) {
    if (LIVE_KINDS.has(u.kind)) for (const [k, v] of Object.entries(u.prices)) row(u.kind as PriceCategory, u.modelId, k, k + ' / ' + (UNIT_NAME[u.unit] ?? u.unit), v, u.costs?.[k] ?? null)
  }
  return out
}
