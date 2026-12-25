import Link from 'next/link'
import { redirect } from 'next/navigation'
import { site } from '@/lib/site'
import { getCurrentUser } from '@/lib/auth'
import { MEMBER_LABEL, partnerEnabled } from '@/lib/pricing/tiers'
import { displayCode, latestApplication, type PartnerTier } from '@/lib/partner/apply'
import { ApplyForm, TierCodeForm } from '@/components/dashboard/partner-forms'
import { PageHeader, card, panel } from '@/components/dashboard/ui'

export const metadata = { title: `会员升级 — ${site.name}` }
export const dynamic = 'force-dynamic'

/** 申请升级、输入会员兑换码。受邀用户和企业合作不提供。 */
export default async function Upgrade({ searchParams }: { searchParams: Promise<{ tier?: string }> }) {
  const user = await getCurrentUser()
  if (!user) return null
  if (!partnerEnabled() || user.invitedBy || user.priceTier === 'channel') redirect('/dashboard/account')
  const last = await latestApplication(user.id), want = (await searchParams).tier
  const usable = last?.status === 'approved' && last.codeExpiresAt! > new Date(), pending = last?.status === 'pending'
  const tier: PartnerTier = user.priceTier === 'agent' || want === 'channel' ? 'channel' : 'agent', name = MEMBER_LABEL[(pending || usable ? last.tier : tier) as PartnerTier]
  const code = !pending && (usable || want === 'code')
  return <>
    <Link href="/dashboard/account" className="text-sm font-medium text-[var(--accent)]">← 返回个人中心</Link>
    <div className="mt-4"><PageHeader title={code ? '输入会员兑换码' : '申请' + name} desc={code ? '兑换后马上生效，之后的调用按新价格计费。' : '提交后由客服审核，通过后你会在个人中心看到会员兑换码。'} /></div>
    {pending ? <p className={`mt-8 ${panel} text-[15px]`}>你的{name}申请正在审核，提交于 {last.createdAt.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })}。通过后，会员兑换码会显示在个人中心。</p>
      : code ? <div className={`mt-8 ${card}`}>{usable && <p className="mb-4 text-[15px] text-[var(--muted)]">兑换码已经填好，点「兑换」就生效。{last.codeExpiresAt!.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })} 前有效，只能由你的账号使用。</p>}<TierCodeForm defaultCode={usable ? displayCode(last.code!) : ''} /></div>
      : <>{last?.status === 'rejected' && <p className={`mt-8 ${panel} text-[15px] text-[var(--muted)]`}>上次申请没有通过{last.note ? '：' + last.note : ''}。可以修改后重新提交。</p>}<div className={`mt-6 ${card}`}><ApplyForm key={tier} tier={tier} /></div></>}
  </>
}
