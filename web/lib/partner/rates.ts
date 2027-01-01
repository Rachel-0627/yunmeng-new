/** 邀请返佣的开关、佣金比例和手续费。每个规格一个比例，所有邀请人相同，和售价分开存，改售价不会改比例。 */
import { eq } from 'drizzle-orm'
import { db } from '../db'
import { memberPrices, memberSettings } from '../db/schema'

type Reader = Pick<typeof db, 'select'>
/** 总开关；关闭时不产生佣金，页面不显示入口。 */
export const partnerEnabled = () => process.env.YUNMENG_REFERRAL === 'on'
/** 一个模型各规格的佣金比例（万分之一）。表里只用 standard_bps 这一列，会员价的列已停用。 */
export async function commissionRates(modelId: string, tx: Reader = db): Promise<Record<string, number>> {
  const rows = await tx.select({ variant: memberPrices.variant, bps: memberPrices.standardBps }).from(memberPrices).where(eq(memberPrices.modelId, modelId))
  return Object.fromEntries(rows.map(r => [r.variant, r.bps]))
}
export const DEFAULT_FEE_BPS = 300
export async function feeBps(tx: Reader = db): Promise<number> {
  const [s] = await tx.select({ fee: memberSettings.feeBps }).from(memberSettings).where(eq(memberSettings.id, 1))
  return s?.fee ?? DEFAULT_FEE_BPS
}
