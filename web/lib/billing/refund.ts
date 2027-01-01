/**
 * 补退：已经扣过钱、后来发现不该收的，把钱退回客户余额。
 * 一笔消费可以分几次退，合计不超过实付。每次都不能撤销。
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '../db'
import { users, creditLedger, chargeRefunds, usageCharges, unitCharges, unitModels } from '../db/schema'
import { displayName } from '../auth/identity'
import { assertAdmin, type Tx } from '../auth/assert-admin'
import { TOKEN_LABEL } from '../pricing/price-types'

type Reader = Tx | typeof db
export type Charge = { requestId: string; userId: string; modelId: string; detail: string; revenueMicroCny: number; refundedMicroCny: number; createdAt: Date }
const UNIT: Record<string, string> = { image: '张', second: '秒', request: '条', kchar: '千字符' }
const qty = (n: number) => n >= 10_000 ? (n / 10_000).toFixed(n % 10_000 ? 1 : 0) + ' 万' : String(n)
/** 「输入 100 万、输出 2 万 token」 */
export const tokenDetail = (t: Record<string, number>) => ['input', 'cacheRead', 'cacheWrite', 'output'].filter(k => t[k] > 0).map(k => TOKEN_LABEL[k] + ' ' + qty(t[k])).join('、') + ' token'
export const unitDetail = (variant: string, units: number, unit?: string | null) => (variant === '标准' ? '' : variant + ' ') + units + ' ' + (UNIT[unit ?? ''] ?? '个单位')

async function refundedOf(ids: string[], tx: Reader) {
  if (!ids.length) return new Map<string, number>()
  const rows = await tx.select({ id: chargeRefunds.requestId, total: sql<string>`sum(${chargeRefunds.amountMicroCny})` }).from(chargeRefunds).where(inArray(chargeRefunds.requestId, ids)).groupBy(chargeRefunds.requestId)
  return new Map(rows.map(r => [r.id, Number(r.total)]))
}
/** 最近的消费（只列已结算、扣了钱的）；给 requestId 时只查那一笔。 */
export async function listCharges(where: { userId: string } | { requestId: string }, tx: Reader = db, limit = 30): Promise<Charge[]> {
  const one = 'requestId' in where
  const [tokens, units] = [
    await tx.select().from(usageCharges).where(and(one ? eq(usageCharges.requestId, where.requestId) : eq(usageCharges.userId, where.userId), sql`${usageCharges.revenueMicroCny} > 0`)).orderBy(desc(usageCharges.createdAt)).limit(limit),
    await tx.select({ c: unitCharges, unit: unitModels.unit }).from(unitCharges).leftJoin(unitModels, eq(unitModels.modelId, unitCharges.modelId)).where(and(one ? eq(unitCharges.requestId, where.requestId) : eq(unitCharges.userId, where.userId), eq(unitCharges.status, 'settled'), sql`${unitCharges.revenueMicroCny} > 0`)).orderBy(desc(unitCharges.createdAt)).limit(limit),
  ]
  const list = [
    ...tokens.map(t => ({ requestId: t.requestId, userId: t.userId, modelId: t.modelId, detail: tokenDetail(t.tokens), revenueMicroCny: t.revenueMicroCny, createdAt: t.createdAt })),
    ...units.map(({ c, unit }) => ({ requestId: c.requestId, userId: c.userId, modelId: c.modelId, detail: unitDetail(c.variant, c.units, unit), revenueMicroCny: c.revenueMicroCny!, createdAt: c.createdAt })),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit)
  const back = await refundedOf(list.map(c => c.requestId), tx)
  return list.map(c => ({ ...c, refundedMicroCny: back.get(c.requestId) ?? 0 }))
}

async function plan(tx: Reader, requestId: string, amount: number) {
  const [charge] = await listCharges({ requestId }, tx)
  if (!charge) throw new Error('找不到这笔消费，或它没有扣过钱')
  const left = charge.revenueMicroCny - charge.refundedMicroCny
  if (left <= 0) throw new Error('这笔消费已经全部退过了')
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('请填写要退的金额')
  if (amount > left) throw new Error('最多还能退 ¥' + left / 1_000_000)
  return charge
}
export type RefundPreview = { requestId: string; amountMicroCny: number; refundedMicroCny: number; customer: string }
/** 确认前给管理员看的结果，不改任何数据。 */
export async function previewRefund(requestId: string, amount: number): Promise<RefundPreview> {
  const charge = await plan(db, requestId, amount)
  const [customer] = await db.select().from(users).where(eq(users.id, charge.userId))
  return { requestId, amountMicroCny: amount, refundedMicroCny: charge.refundedMicroCny, customer: displayName(customer) }
}
/** expectedRefunded 是预览时已经退过的金额，防止连点或两个人同时操作造成重复退。 */
export async function createRefund(input: { requestId: string; amountMicroCny: number; expectedRefunded: number; reason: string; actorId: string }) {
  const reason = input.reason.trim()
  if (!reason || reason.length > 200) throw new Error('请写明为什么退（200 字以内）')
  return db.transaction(async tx => {
    await assertAdmin(tx, input.actorId)
    // 锁住这笔消费，同一笔的补退依次进行
    await tx.select({ id: usageCharges.requestId }).from(usageCharges).where(eq(usageCharges.requestId, input.requestId)).for('update')
    await tx.select({ id: unitCharges.requestId }).from(unitCharges).where(eq(unitCharges.requestId, input.requestId)).for('update')
    const charge = await plan(tx, input.requestId, input.amountMicroCny)
    if (charge.refundedMicroCny !== input.expectedRefunded) throw new Error('这笔消费刚刚有过补退，请重新核对')
    const [r] = await tx.insert(chargeRefunds).values({ requestId: input.requestId, userId: charge.userId, amountMicroCny: input.amountMicroCny, reason, actorId: input.actorId }).returning()
    await tx.insert(creditLedger).values({ userId: charge.userId, deltaMicroCny: input.amountMicroCny, type: 'refund', refType: 'charge_refund', refId: r.id, note: '补退 ' + charge.modelId })
    return r
  })
}
