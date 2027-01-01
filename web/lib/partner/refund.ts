/**
 * 补退：已经扣过钱、后来发现不该收的，把钱退回客户余额，并按同样比例收回邀请人的佣金。
 *   - 佣金还没结算：直接去掉。
 *   - 已经发放：记在账上，从邀请人以后的结算里扣（settle.ts），不动对方自己充值的钱。
 * 一笔消费可以分几次退，合计不超过实付。每次都不能撤销。
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '../db'
import { users, creditLedger, commissions, chargeRefunds, usageCharges, unitCharges, unitModels } from '../db/schema'
import { displayName } from '../auth/identity'
import { assertAdmin } from '../auth/assert-admin'
import { pendingOf } from './settle'
import { TOKEN_LABEL } from '../pricing/price-types'
import type { Tx } from './commission'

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

/** 退到累计 refunded 时，这笔佣金一共该收回多少；全退则全部收回。 */
export const clawbackTotal = (amount: number, refunded: number, revenue: number) => refunded >= revenue ? amount : Math.min(amount, Number((BigInt(amount) * BigInt(refunded) + BigInt(revenue) / BigInt(2)) / BigInt(revenue)))

async function plan(tx: Reader, requestId: string, amount: number) {
  const [charge] = await listCharges({ requestId }, tx)
  if (!charge) throw new Error('找不到这笔消费，或它没有扣过钱')
  const left = charge.revenueMicroCny - charge.refundedMicroCny
  if (left <= 0) throw new Error('这笔消费已经全部退过了')
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('请填写要退的金额')
  if (amount > left) throw new Error('最多还能退 ¥' + left / 1_000_000)
  const [com] = await tx.select().from(commissions).where(eq(commissions.requestId, requestId))
  const live = com && (com.status === 'pending' || com.status === 'credited') ? com : null
  const back = live ? Math.max(0, clawbackTotal(live.amountMicroCny, charge.refundedMicroCny + amount, charge.revenueMicroCny) - live.reversedMicroCny) : 0
  return { charge, com: live, back, mode: back === 0 ? 'none' as const : live!.status === 'pending' ? 'direct' as const : 'next' as const }
}
export type RefundPreview = { requestId: string; amountMicroCny: number; refundedMicroCny: number; customer: string; clawbackMicroCny: number; mode: 'none' | 'direct' | 'next'; inviter: string | null; period: string | null; pendingMicroCny: number }
/** 确认前给管理员看的结果，不改任何数据。 */
export async function previewRefund(requestId: string, amount: number): Promise<RefundPreview> {
  const { charge, com, back, mode } = await plan(db, requestId, amount)
  const [customer] = await db.select().from(users).where(eq(users.id, charge.userId))
  const [inviter] = customer.invitedBy ? await db.select().from(users).where(eq(users.id, customer.invitedBy)) : []
  const pending = com ? await pendingOf(com.inviterId, null) : { ok: 0, flagged: 0 }
  return { requestId, amountMicroCny: amount, refundedMicroCny: charge.refundedMicroCny, customer: displayName(customer), clawbackMicroCny: back, mode, inviter: inviter ? displayName(inviter) : null, period: com?.period ?? null, pendingMicroCny: pending.ok + pending.flagged }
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
    const [first] = await tx.select({ inviterId: commissions.inviterId }).from(commissions).where(eq(commissions.requestId, input.requestId))
    // 与每月结算共用邀请人的锁，避免一边发放一边收回
    if (first) await tx.select({ id: users.id }).from(users).where(eq(users.id, first.inviterId)).for('update')
    const { charge, com, back, mode } = await plan(tx, input.requestId, input.amountMicroCny)
    if (charge.refundedMicroCny !== input.expectedRefunded) throw new Error('这笔消费刚刚有过补退，请重新核对')
    if (com && back > 0) {
      const reversed = com.reversedMicroCny + back
      await tx.update(commissions).set({ reversedMicroCny: reversed, ...(mode === 'direct' && reversed >= com.amountMicroCny ? { status: 'reversed', reason: 'refund' } : {}) }).where(eq(commissions.requestId, com.requestId))
    }
    const [r] = await tx.insert(chargeRefunds).values({
      requestId: input.requestId, userId: charge.userId, amountMicroCny: input.amountMicroCny, reason, actorId: input.actorId, inviterId: first?.inviterId ?? null,
      clawbackMicroCny: back, clawbackMode: mode, clawbackLeftMicroCny: mode === 'next' ? back : 0, clawbackPeriod: mode === 'direct' ? com!.period : null,
    }).returning()
    await tx.insert(creditLedger).values({ userId: charge.userId, deltaMicroCny: input.amountMicroCny, type: 'refund', refType: 'charge_refund', refId: r.id, note: '补退 ' + charge.modelId })
    return r
  })
}
