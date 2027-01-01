/**
 * 佣金提现：用户申请 → 立即从余额扣出（锁定，防止边提现边花掉）→ 管理员线下打款后标记已发放，或驳回退回余额。
 * 只有佣金能提：可提金额 = min(累计入账佣金 − 已提和在途, 可用余额)。充值的钱不能提。
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '../db'
import { users, creditLedger, requestBudgets, withdrawals } from '../db/schema'
import { cnyToMicro } from '../money'
import { heldStates } from '../gateway/budget'
import { partnerEnabled } from './rates'
import { assertAdmin } from '../auth/assert-admin'
import type { Tx } from './commission'

export const MIN_WITHDRAW_MICRO = 50_000_000
export const METHOD_LABEL: Record<string, string> = { alipay: '支付宝', wechat: '微信' }

export async function withdrawable(userId: string, tx: Tx | typeof db = db): Promise<number> {
  const [l] = await tx.select({
    balance: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}),0)`,
    commission: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}) filter (where ${creditLedger.type} in ('commission','withdraw')),0)`,
  }).from(creditLedger).where(eq(creditLedger.userId, userId))
  const [h] = await tx.select({ total: sql<string>`coalesce(sum(${requestBudgets.reservedMicroCny}),0)` }).from(requestBudgets).where(and(eq(requestBudgets.userId, userId), inArray(requestBudgets.status, heldStates)))
  // 提现精确到分
  return Math.floor(Math.max(0, Math.min(Number(l.commission), Number(l.balance) - Number(h.total))) / 10_000) * 10_000
}

export async function requestWithdrawal(userId: string, input: { amountYuan: string; method: string; account: string; payee: string }) {
  if (!partnerEnabled()) throw new Error('提现暂未开放')
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(input.amountYuan.trim())) throw new Error('金额最多两位小数')
  const amount = cnyToMicro(input.amountYuan)
  const account = input.account.trim(), payee = input.payee.trim()
  if (!METHOD_LABEL[input.method]) throw new Error('请选择收款方式')
  if (!account || account.length > 100 || !payee || payee.length > 50) throw new Error('请填写收款账号和姓名')
  if (amount < MIN_WITHDRAW_MICRO) throw new Error('单次最少提现 ¥' + MIN_WITHDRAW_MICRO / 1_000_000)
  return db.transaction(async tx => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update')
    if (!user || user.status !== 'active') throw new Error('账号不可用')
    const [open] = await tx.select({ id: withdrawals.id }).from(withdrawals).where(and(eq(withdrawals.userId, userId), eq(withdrawals.status, 'pending')))
    if (open) throw new Error('已有一笔提现在审核，处理完再申请')
    if (amount > await withdrawable(userId, tx)) throw new Error('超过可提现金额')
    const [w] = await tx.insert(withdrawals).values({ userId, amountMicroCny: amount, method: input.method, account, payee }).returning()
    await tx.insert(creditLedger).values({ userId, deltaMicroCny: -amount, type: 'withdraw', refType: 'withdrawal', refId: w.id, note: '佣金提现（审核中先扣出）' })
    return w
  })
}

/** 已线下打款 → paid；驳回 → 退回余额。每笔只能处理一次。 */
export async function decideWithdrawal(id: string, paid: boolean, note: string, actorId: string) {
  return db.transaction(async tx => {
    await assertAdmin(tx, actorId)
    const [w] = await tx.select().from(withdrawals).where(eq(withdrawals.id, id)).for('update')
    if (!w || w.status !== 'pending') throw new Error('该申请已处理')
    if (!paid && !note.trim()) throw new Error('驳回请写明原因')
    await tx.update(withdrawals).set({ status: paid ? 'paid' : 'rejected', note: note.trim().slice(0, 200), actorId, decidedAt: new Date() }).where(eq(withdrawals.id, id))
    if (!paid) await tx.insert(creditLedger).values({ userId: w.userId, deltaMicroCny: w.amountMicroCny, type: 'withdraw', refType: 'withdrawal', refId: w.id, note: '提现未通过，退回余额' })
    return w
  })
}
export const listMyWithdrawals = (userId: string) => db.select().from(withdrawals).where(eq(withdrawals.userId, userId)).orderBy(desc(withdrawals.createdAt)).limit(20)
