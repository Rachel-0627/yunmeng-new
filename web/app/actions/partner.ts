'use server'
/** 邀请返佣与代理/渠道：用户申请、兑换、提现；管理员审核。 */
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { hasOpsAccess } from '@/lib/auth/ops'
import { checkRate } from '@/lib/rate-limit'
import { clientIp } from '@/lib/gateway/client-ip'
import { logger } from '@/lib/logger'
import { formatCny } from '@/lib/money'
import { submitApplication, redeemTierCode, decideApplication, resetTier, PARTNER_LABEL } from '@/lib/partner/apply'
import { requestWithdrawal, decideWithdrawal } from '@/lib/partner/withdraw'
import { releaseCommissions } from '@/lib/partner/commission'
import { reviewReferral } from '@/lib/partner/invite'

export type PartnerState = { ok: boolean; message: string } | undefined
const text = (form: FormData, k: string) => String(form.get(k) ?? '')
/** 业务错误都是中文提示，可以直接给用户看；数据库等内部错误只记日志。 */
function fail(e: unknown): PartnerState {
  const m = e instanceof Error ? e.message : ''
  if (/^[\u4e00-\u9fa5]/.test(m)) return { ok: false, message: m.slice(0, 100) }
  logger.error('邀请返佣操作失败', { detail: m.slice(0, 200) })
  return { ok: false, message: '操作失败，请稍后再试' }
}
async function asUser(run: (userId: string) => Promise<PartnerState>): Promise<PartnerState> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, message: '请重新登录' }
  try {
    if (!(await checkRate('partner-user:' + user.id, 20, 600)).ok || !(await checkRate('partner-ip:' + clientIp(await headers()), 60, 600)).ok) return { ok: false, message: '操作过于频繁，请 10 分钟后再试' }
    const r = await run(user.id)
    revalidatePath('/dashboard', 'layout')
    return r
  } catch (e) { return fail(e) }
}
export const applyPartner = async (_p: PartnerState, form: FormData) => asUser(async id => {
  await submitApplication(id, { tier: text(form, 'tier'), contact: text(form, 'contact'), detail: text(form, 'detail') })
  return { ok: true, message: '申请已提交，审核通过后兑换码会显示在这个页面' }
})
export const redeemPartner = async (_p: PartnerState, form: FormData) => asUser(async id => {
  const tier = await redeemTierCode(id, text(form, 'code'))
  logger.info('兑换档位', { userId: id, tier })
  return { ok: true, message: '兑换成功，你已经是云梦' + PARTNER_LABEL[tier] }
})
export const withdraw = async (_p: PartnerState, form: FormData) => asUser(async id => {
  await releaseCommissions(id)
  const w = await requestWithdrawal(id, { amountYuan: text(form, 'amount'), method: text(form, 'method'), account: text(form, 'account'), payee: text(form, 'payee') })
  logger.info('申请提现', { userId: id, withdrawalId: w.id, amount: w.amountMicroCny })
  return { ok: true, message: '已提交提现 ' + formatCny(w.amountMicroCny) + '，审核后打款' }
})

/** 后台审核统一入口：每个按钮带 kind 和 id。 */
export async function reviewPartner(_p: PartnerState, form: FormData): Promise<PartnerState> {
  const [user, ok] = await Promise.all([getCurrentUser(), hasOpsAccess()])
  if (!user || !ok) return { ok: false, message: '未授权' }
  const id = z.uuid().safeParse(form.get('id')), kind = text(form, 'kind'), yes = text(form, 'decision') === 'yes', note = text(form, 'note')
  if (!id.success) return { ok: false, message: '参数无效' }
  try {
    let message: string
    if (kind === 'application') { await decideApplication(id.data, yes, note, user.id); message = yes ? '已通过，兑换码已显示在对方页面' : '已拒绝' }
    else if (kind === 'withdrawal') { await decideWithdrawal(id.data, yes, note, user.id); message = yes ? '已记为已打款' : '已驳回，金额退回对方余额' }
    else if (kind === 'referral') { const n = await reviewReferral(id.data, yes, user.id); message = yes ? '已确认正常' : '已判定作弊，取消 ' + n + ' 笔佣金' }
    else if (kind === 'tier') { await resetTier(id.data, user.id); message = '已改回标准售价' }
    else return { ok: false, message: '参数无效' }
    logger.info('代理与提现审核', { kind, id: id.data, yes, by: user.id })
    revalidatePath('/ops-2f8a/partners')
    return { ok: true, message }
  } catch (e) { return fail(e) }
}
