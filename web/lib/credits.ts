/** 人民币账本：只追加，不修改历史流水。海外支付结算在 1A 禁用。 */
import { sql } from 'drizzle-orm'
import { db } from './db'
import { creditLedger } from './db/schema'
import { microToCny } from './money'

export type SettleResult =
  | { applied: true; userId: string; creditsMicroCny: number }
  | { applied: false; reason: 'not_paid' | 'already_settled' }

export async function settlePayment(_externalId: string, _providerName?: string, _verifyHandle?: string): Promise<SettleResult> {
  throw new Error('1A: 旧美元支付结算已禁用')
}
export async function getBalanceMicroCny(userId: string): Promise<number> {
  const [row] = await db.select({ total: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}), 0)` })
    .from(creditLedger).where(sql`${creditLedger.userId} = ${userId}`)
  const total = Number(row?.total ?? 0)
  microToCny(total) // 拒绝超出 JS 安全整数范围的账本总额
  return total
}
export async function appendLedger(input: {
  userId: string; deltaMicroCny: number; type: 'usage' | 'refund' | 'adjustment'
  refType?: string; refId?: string; note?: string
}) {
  microToCny(input.deltaMicroCny)
  if (input.deltaMicroCny === 0) throw new RangeError('不允许零金额流水')
  await db.insert(creditLedger).values({
    userId: input.userId, deltaMicroCny: input.deltaMicroCny, type: input.type,
    refType: input.refType ?? null, refId: input.refId ?? null, note: input.note ?? null,
  })
}
