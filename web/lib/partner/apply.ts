/**
 * 会员升级（高级会员 agent、企业合作 channel）：没有邀请人的用户提交申请 → 管理员通过后生成兑换码（只有申请人本人能用，30 天有效）→ 本人兑换后生效。
 * 通过邀请注册的用户不能自己申请，也不能兑换；管理员可以直接改任何人的等级。
 */
import { and, desc, eq, inArray } from 'drizzle-orm'
import { db } from '../db'
import { users, tierApplications } from '../db/schema'
import { generateCode, normalizeCode } from '../billing/redeem'
import { MEMBER_LABEL, partnerEnabled, type Tier } from '../pricing/tiers'
import { assertAdmin } from './admin'

const CODE_DAYS = 30
export type PartnerTier = 'agent' | 'channel'
type Applicant = { invitedBy: string | null; priceTier: string; status: string }
/** 能否申请；返回不能的原因。 */
export function applyIssue(user: Applicant, tier: PartnerTier): string | null {
  if (!partnerEnabled()) return '暂未开放'
  if (user.status !== 'active') return '账号不可用'
  if (user.invitedBy) return '通过邀请注册的账号不能申请升级'
  if (user.priceTier === 'channel' || user.priceTier === tier) return '你已经是' + MEMBER_LABEL[user.priceTier as PartnerTier]
  return null
}
const isTier = (t: string): t is PartnerTier => t === 'agent' || t === 'channel'

export async function submitApplication(userId: string, input: { tier: string; contact: string; detail: string }) {
  const contact = input.contact.trim(), detail = input.detail.trim(), tier = input.tier
  if (!isTier(tier)) throw new Error('请选择要申请的等级')
  if (!contact || contact.length > 100) throw new Error('请填写微信号或手机号')
  if (detail.length < 5 || detail.length > 500) throw new Error('请简单介绍你的客户或用途（5–500 字）')
  return db.transaction(async tx => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update')
    if (!user) throw new Error('账号不可用')
    const issue = applyIssue(user, tier); if (issue) throw new Error(issue)
    const [open] = await tx.select().from(tierApplications).where(and(eq(tierApplications.userId, userId), inArray(tierApplications.status, ['pending', 'approved'])))
    if (open && !(open.status === 'approved' && open.codeExpiresAt!.getTime() <= Date.now())) throw new Error(open.status === 'pending' ? '申请正在审核，请耐心等待' : '申请已通过，请先兑换')
    if (open) await tx.update(tierApplications).set({ status: 'rejected', note: '兑换码过期未使用' }).where(eq(tierApplications.id, open.id))
    const [a] = await tx.insert(tierApplications).values({ userId, tier, contact, detail }).returning()
    return a
  })
}
export async function decideApplication(id: string, approve: boolean, note: string, actorId: string) {
  return db.transaction(async tx => {
    await assertAdmin(tx, actorId)
    const [a] = await tx.select().from(tierApplications).where(eq(tierApplications.id, id)).for('update')
    if (!a || a.status !== 'pending') throw new Error('该申请已处理')
    const common = { note: note.trim().slice(0, 200), actorId, decidedAt: new Date() }
    const [u] = await tx.update(tierApplications).set(approve
      ? { ...common, status: 'approved', code: normalizeCode(generateCode()), codeExpiresAt: new Date(Date.now() + CODE_DAYS * 86400_000) }
      : { ...common, status: 'rejected' }).where(eq(tierApplications.id, id)).returning()
    return u
  })
}
export async function redeemTierCode(userId: string, input: string) {
  const code = normalizeCode(input)
  return db.transaction(async tx => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update')
    if (!user) throw new Error('账号不可用')
    const [a] = code.length === 16 ? await tx.select().from(tierApplications).where(eq(tierApplications.code, code)).for('update') : []
    // 别人的码、错码一律同一句话
    if (!a || a.userId !== userId || a.status !== 'approved') throw new Error('兑换码无效')
    if (a.codeExpiresAt!.getTime() <= Date.now()) throw new Error('兑换码已过期，请重新申请')
    const tier = a.tier as PartnerTier
    const issue = applyIssue(user, tier); if (issue) throw new Error(issue)
    await tx.update(tierApplications).set({ status: 'redeemed', redeemedAt: new Date() }).where(eq(tierApplications.id, a.id))
    await tx.update(users).set({ priceTier: tier, tierSince: new Date(), updatedAt: new Date() }).where(eq(users.id, userId))
    return tier
  })
}
/** 管理员直接改等级，不用对方申请。只影响之后的请求；已经被满足的申请（待审核或没兑换的）一起结束，免得再去审核或兑换。 */
export async function setTier(userId: string, tier: Tier, actorId: string) {
  return db.transaction(async tx => {
    await assertAdmin(tx, actorId)
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update')
    if (!user) throw new Error('账号不存在')
    if (user.priceTier === tier) throw new Error('对方已经是' + MEMBER_LABEL[tier])
    await tx.update(users).set({ priceTier: tier, tierSince: tier === 'standard' ? null : new Date(), updatedAt: new Date() }).where(eq(users.id, userId))
    if (tier !== 'standard') await tx.update(tierApplications).set({ status: 'redeemed', note: '管理员直接设为' + MEMBER_LABEL[tier], actorId, decidedAt: new Date(), redeemedAt: new Date() }).where(and(eq(tierApplications.userId, userId), inArray(tierApplications.status, ['pending', 'approved']), tier === 'agent' ? eq(tierApplications.tier, 'agent') : undefined))
  })
}
/** 暂停或恢复给某个邀请人发放佣金；佣金照常记账。 */
export async function setCommissionPaused(userId: string, paused: boolean, actorId: string) {
  return db.transaction(async tx => {
    await assertAdmin(tx, actorId)
    await tx.update(users).set({ commissionPausedAt: paused ? new Date() : null }).where(eq(users.id, userId))
  })
}
export const latestApplication = async (userId: string) => (await db.select().from(tierApplications).where(eq(tierApplications.userId, userId)).orderBy(desc(tierApplications.createdAt)).limit(1))[0] ?? null
/** 展示用：YM-XXXX-XXXX-XXXX-XXXX */
export const displayCode = (code: string) => 'YM-' + code.match(/.{4}/g)!.join('-')
