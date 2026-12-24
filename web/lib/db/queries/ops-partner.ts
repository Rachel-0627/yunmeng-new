/** 后台「代理与提现」页的查询。 */
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '../index'
import { users, commissions, withdrawals, tierApplications } from '../schema'

const who = { email: users.email, username: users.username }
export async function partnerBoard() {
  const inviter = alias(users, 'inviter')
  const [applications, payouts, members, flagged] = await Promise.all([
    db.select({ a: tierApplications, u: who }).from(tierApplications).innerJoin(users, eq(users.id, tierApplications.userId)).orderBy(sql`${tierApplications.status} = 'pending' desc`, desc(tierApplications.createdAt)).limit(100),
    db.select({ w: withdrawals, u: who }).from(withdrawals).innerJoin(users, eq(users.id, withdrawals.userId)).orderBy(sql`${withdrawals.status} = 'pending' desc`, desc(withdrawals.createdAt)).limit(100),
    db.select({ id: users.id, ...who, priceTier: users.priceTier }).from(users).where(ne(users.priceTier, 'standard')).orderBy(users.priceTier, users.createdAt),
    db.select({ id: users.id, ...who, status: users.referralStatus, createdAt: users.createdAt, inviterEmail: inviter.email, inviterName: inviter.username }).from(users).innerJoin(inviter, eq(inviter.id, users.invitedBy)).where(inArray(users.referralStatus, ['flagged', 'blocked'])).orderBy(sql`${users.referralStatus} = 'flagged' desc`, desc(users.createdAt)).limit(100),
  ])
  const ids = flagged.map(f => f.id)
  const pending = ids.length ? await db.select({ id: commissions.inviteeId, total: sql<string>`sum(${commissions.amountMicroCny})` }).from(commissions).where(and(inArray(commissions.inviteeId, ids), eq(commissions.status, 'pending'))).groupBy(commissions.inviteeId) : []
  return { applications, payouts, members, flagged: flagged.map(f => ({ ...f, pendingMicroCny: Number(pending.find(p => p.id === f.id)?.total ?? 0) })) }
}
