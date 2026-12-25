/** 读会员价格表与手续费。标准会员不用查。 */
import { eq } from 'drizzle-orm'
import { db } from '../db'
import { memberPrices, memberSettings } from '../db/schema'
import type { MemberRate } from './member-types'
import type { ModelRates, Tier } from './tiers'

type Reader = Pick<typeof db, 'select'>
const toRate = (r: typeof memberPrices.$inferSelect): MemberRate => ({ standard: r.standard, agent: r.agent, channel: r.channel, standardBps: r.standardBps, agentBps: r.agentBps })

export async function modelRates(modelId: string, tx: Reader = db): Promise<ModelRates> {
  const rows = await tx.select().from(memberPrices).where(eq(memberPrices.modelId, modelId))
  return Object.fromEntries(rows.map(r => [r.variant, toRate(r)]))
}
/** 计费用：标准会员直接返回空表，不查库。 */
export const ratesFor = async (modelId: string, tier: Tier, tx: Reader = db): Promise<ModelRates> => tier === 'standard' ? {} : modelRates(modelId, tx)
export async function allRates(tx: Reader = db): Promise<Map<string, ModelRates>> {
  const out = new Map<string, ModelRates>()
  for (const r of await tx.select().from(memberPrices)) out.set(r.modelId, { ...out.get(r.modelId), [r.variant]: toRate(r) })
  return out
}
export const DEFAULT_FEE_BPS = 300
export async function feeBps(tx: Reader = db): Promise<number> {
  const [s] = await tx.select({ fee: memberSettings.feeBps }).from(memberSettings).where(eq(memberSettings.id, 1))
  return s?.fee ?? DEFAULT_FEE_BPS
}
