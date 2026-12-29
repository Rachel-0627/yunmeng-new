/** 后台所有等管理员处理的件数。总览的「待办」、顶部菜单的角标都读这里，和各页列出来的内容用同一套条件。 */
import { eq, sql } from 'drizzle-orm'
import { db } from '../index'
import { requestBudgets, tierApplications, unitCharges, users, withdrawals } from '../schema'
import { reviewQueue } from '../../gateway/reconcile'

export type OpsTodo = { /** 按 Token 扣款待核对 */ tokenReviews: number; /** 按张、按秒扣款待核对 */ unitReviews: number; payouts: number; applications: number; flagged: number }
const n = sql<number>`count(*)::int`
export async function opsTodo(): Promise<OpsTodo> {
  const [[t], [u], [w], [a], [f]] = await Promise.all([
    db.select({ n }).from(requestBudgets).where(reviewQueue()),
    db.select({ n }).from(unitCharges).where(eq(unitCharges.status, 'review')),
    db.select({ n }).from(withdrawals).where(eq(withdrawals.status, 'pending')),
    db.select({ n }).from(tierApplications).where(eq(tierApplications.status, 'pending')),
    db.select({ n }).from(users).where(eq(users.referralStatus, 'flagged')),
  ])
  return { tokenReviews: t.n, unitReviews: u.n, payouts: w.n, applications: a.n, flagged: f.n }
}
/** 两种待核对扣款合在一起，都在「异常对账」页处理。 */
export const reviewTodo = (t: OpsTodo) => t.tokenReviews + t.unitReviews
export const partnerTodo = (t: OpsTodo) => t.payouts + t.applications + t.flagged
/** 菜单地址 → 角标数字 */
export const navBadges = (t: OpsTodo): Record<string, number> => ({ '/ops-2f8a/reviews': reviewTodo(t), '/ops-2f8a/partners': partnerTodo(t) })
