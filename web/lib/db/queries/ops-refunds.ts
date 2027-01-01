/** 后台「补退」页的查询，以及按编号找人。 */
import { desc, eq, ilike, inArray, or, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { db } from '../index'
import { users, chargeRefunds, unitCharges, usageCharges } from '../schema'
import { displayName } from '../../auth/identity'
import { parseMemberNo } from '../../auth/member-no'
import { listCharges, type Charge } from '../../billing/refund'

const who = { id: users.id, email: users.email, username: users.username, memberNo: users.memberNo }
const actor = alias(users, 'actor')
/** 按会员编号、邮箱或用户名找人；没填则不筛选。 */
export function matchUser(q: string): SQL | undefined {
  if (!q) return undefined
  const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%', no = parseMemberNo(q)
  return or(ilike(users.email, like), ilike(users.username, like), no ? eq(users.memberNo, no) : undefined)
}

/** 补退页：按请求 ID、会员编号、邮箱或用户名找消费。 */
export async function findCharges(q: string): Promise<{ charges: (Charge & { who: string })[]; note: string | null }> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q)
  if (uuid) {
    const list = await listCharges({ requestId: q.toLowerCase() })
    const [u] = list[0] ? await db.select().from(users).where(eq(users.id, list[0].userId)) : []
    return { charges: list.map(c => ({ ...c, who: displayName(u) })), note: list.length ? null : '找不到这笔消费，或它没有扣过钱。' }
  }
  const found = await db.select(who).from(users).where(matchUser(q)).limit(6)
  if (found.length !== 1) return { charges: [], note: found.length ? '找到 ' + (found.length > 5 ? '5 个以上' : found.length + ' 个') + '账号，请填完整的编号或邮箱：' + found.slice(0, 5).map(displayName).join('、') : '没有找到这个账号。' }
  const charges = await listCharges({ userId: found[0].id })
  return { charges: charges.map(c => ({ ...c, who: displayName(found[0]) })), note: charges.length ? null : displayName(found[0]) + ' 还没有扣过钱的消费。' }
}
export async function refundHistory(limit = 100) {
  const rows = await db.select({ r: chargeRefunds, u: who, actor: { email: actor.email, username: actor.username } }).from(chargeRefunds)
    .innerJoin(users, eq(users.id, chargeRefunds.userId)).leftJoin(actor, eq(actor.id, chargeRefunds.actorId)).orderBy(desc(chargeRefunds.createdAt)).limit(limit)
  const ids = [...new Set(rows.map(r => r.r.requestId))]
  if (!ids.length) return []
  const [t, u] = await Promise.all([
    db.select({ id: usageCharges.requestId, model: usageCharges.modelId, at: usageCharges.createdAt }).from(usageCharges).where(inArray(usageCharges.requestId, ids)),
    db.select({ id: unitCharges.requestId, model: unitCharges.modelId, at: unitCharges.createdAt }).from(unitCharges).where(inArray(unitCharges.requestId, ids)),
  ])
  const charges = new Map([...t, ...u].map(c => [c.id, c]))
  return rows.map(r => ({ ...r, charge: charges.get(r.r.requestId) ?? null }))
}
