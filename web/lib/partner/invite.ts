/** 邀请码与邀请关系。关系只在注册时绑定一次；被邀请人之后不能自己申请升级。 */
import { createHmac, randomBytes } from 'node:crypto'
import { and, eq, isNull, or, sql } from 'drizzle-orm'
import { db } from '../db'
import { users, commissions } from '../db/schema'
import { partnerEnabled } from '../pricing/tiers'
import { assertAdmin } from './admin'

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const INVITE_COOKIE = 'ym_ref'
export const INVITE_COOKIE_DAYS = 30
export function normalizeInvite(input: string) {
  const s = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(s) ? s : null
}
/** 每人一个固定邀请码，第一次用到时生成。 */
export async function ensureInviteCode(user: { id: string; inviteCode: string | null }): Promise<string> {
  if (user.inviteCode) return user.inviteCode
  for (let i = 0; i < 5; i++) {
    const code = Array.from(randomBytes(8), b => ALPHABET[b & 31]).join('')
    const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.inviteCode, code))
    if (taken) continue
    await db.update(users).set({ inviteCode: code }).where(and(eq(users.id, user.id), isNull(users.inviteCode)))
    const [row] = await db.select({ code: users.inviteCode }).from(users).where(eq(users.id, user.id))
    if (row?.code) return row.code
  }
  throw new Error('邀请码生成失败，请重试')
}
/** 邀请码对应的可用邀请人；企业合作不参与邀请。 */
export async function findInviter(code: string | null | undefined) {
  const c = partnerEnabled() && code ? normalizeInvite(code) : null
  if (!c) return null
  const [u] = await db.select({ id: users.id, ipHash: users.ipHash, status: users.status, priceTier: users.priceTier }).from(users).where(eq(users.inviteCode, c))
  return u && u.status === 'active' && u.priceTier !== 'channel' ? { id: u.id, ipHash: u.ipHash } : null
}
/** IP 只存带密钥的摘要。取不到真实 IP 时返回 null，不参与判断。 */
export function ipDigest(ip: string): string | null {
  const secret = process.env.AUTH_SECRET
  return !secret || ip === 'direct' || ip === 'unknown' ? null : createHmac('sha256', secret).update('yunmeng-ip:' + ip).digest('hex').slice(0, 32)
}
/** 与邀请人、或同一邀请人的其他好友来自同一网络：先标记，佣金照记但不入账，等人工确认。 */
export async function looksSelfInvited(inviter: { id: string; ipHash: string | null }, ipHash: string | null) {
  if (!ipHash) return false
  const [hit] = await db.select({ id: users.id }).from(users).where(and(eq(users.ipHash, ipHash), or(eq(users.id, inviter.id), eq(users.invitedBy, inviter.id)))).limit(1)
  return !!hit
}
export async function touchIp(userId: string, ip: string) {
  const ipHash = ipDigest(ip)
  if (ipHash) await db.update(users).set({ ipHash }).where(eq(users.id, userId))
}
/** 管理员确认邀请关系正常，或判定作弊（未入账的佣金全部取消）。 */
export async function reviewReferral(inviteeId: string, ok: boolean, actorId: string) {
  return db.transaction(async tx => {
    await assertAdmin(tx, actorId)
    const [invitee] = await tx.select({ invitedBy: users.invitedBy }).from(users).where(eq(users.id, inviteeId))
    if (!invitee?.invitedBy) throw new Error('该用户没有邀请人')
    // 与每月结算使用同一把锁，避免一边入账一边取消
    await tx.select({ id: users.id }).from(users).where(eq(users.id, invitee.invitedBy)).for('update')
    const [current] = await tx.select({ status: users.referralStatus }).from(users).where(eq(users.id, inviteeId))
    if (current.status === 'blocked') throw new Error('已判定作弊，不能再改')
    await tx.update(users).set({ referralStatus: ok ? 'ok' : 'blocked' }).where(eq(users.id, inviteeId))
    if (ok) return 0
    return (await tx.update(commissions).set({ status: 'reversed', reason: 'cheat', reversedMicroCny: sql`${commissions.amountMicroCny}` }).where(and(eq(commissions.inviteeId, inviteeId), eq(commissions.status, 'pending'))).returning({ id: commissions.requestId })).length
  })
}
