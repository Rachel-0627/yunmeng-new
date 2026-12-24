import Link from 'next/link'
import { notFound } from 'next/navigation'
import { site } from '@/lib/site'
import { getCurrentUser } from '@/lib/auth'
import { partnerEnabled } from '@/lib/pricing/tiers'
import { PARTNER_LABEL, displayCode, latestApplication, type PartnerTier } from '@/lib/partner/apply'
import { ApplyForm, TierCodeForm } from '@/components/dashboard/partner-forms'
import { PageHeader, SectionTitle, card, panel } from '@/components/dashboard/ui'

export const metadata = { title: `代理与渠道 — ${site.name}` }
export const dynamic = 'force-dynamic'
const day = (d: Date) => d.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })
const KINDS = [
  { t: '代理', lines: ['自己调用享受代理价，比标准售价低', '可以邀请好友，好友每次消费你都有佣金', '佣金不需要解锁，满 7 天自动进余额，可申请提现'] },
  { t: '渠道', lines: ['自己调用享受渠道价，三档里最低', '适合用量大、自己有客户的伙伴', '不参与邀请返佣'] },
]

export default async function Partner() {
  const user = await getCurrentUser()
  if (!user) return null
  // 通过邀请注册的用户看不到入口，直接打开网址也不提供
  if (!partnerEnabled() || user.invitedBy) notFound()
  const last = await latestApplication(user.id), tier = user.priceTier
  const usable = last?.status === 'approved' && last.codeExpiresAt! > new Date()
  return <>
    <PageHeader title="代理与渠道" desc="提交申请，审核通过后拿到兑换码，兑换后立即按对应价格计费。" />
    {tier !== 'standard' && <div className={`mt-8 ${panel}`}><p className="text-[15px] font-medium">你现在是云梦{PARTNER_LABEL[tier as PartnerTier]}</p><p className="mt-1.5 text-[15px] text-[var(--muted)]">你的价格见 <Link href="/dashboard/pricing" className="text-[var(--accent)] hover:underline">模型价格</Link>。</p></div>}
    {tier === 'standard' && <div className="mt-8 grid gap-4 sm:grid-cols-2">{KINDS.map(k => <div key={k.t} className={card}><h2 className="text-lg font-semibold">{k.t}</h2><ul className="mt-3 list-disc space-y-1.5 pl-5 text-[15px] leading-7 text-[var(--muted)]">{k.lines.map(l => <li key={l}>{l}</li>)}</ul></div>)}</div>}
    {tier !== 'channel' && (last?.status === 'pending' ? <div className={`mt-8 ${panel}`}><p className="text-[15px] font-medium">{PARTNER_LABEL[last.tier as PartnerTier]}申请审核中</p><p className="mt-1.5 text-[15px] text-[var(--muted)]">{day(last.createdAt)} 提交。通过后兑换码会显示在这里。</p></div>
      : usable ? <><SectionTitle className="mt-12">申请已通过，兑换{PARTNER_LABEL[last.tier as PartnerTier]}码</SectionTitle><div className={`mt-5 ${card}`}><p className="mb-4 text-[15px] text-[var(--muted)]">兑换码已填好，点「兑换」就生效。{day(last.codeExpiresAt!)} 前有效，只能由你的账号使用。</p><TierCodeForm defaultCode={displayCode(last.code!)} /></div></>
      : <><SectionTitle className="mt-12">{tier === 'agent' ? '申请成为渠道' : '提交申请'}</SectionTitle>
        {last?.status === 'rejected' && <p className={`mt-5 ${panel} text-[15px] text-[var(--muted)]`}>上次申请没有通过{last.note ? '：' + last.note : '。'}{last.note && '。'}可以修改后重新提交。</p>}
        <div className={`mt-5 ${card}`}><ApplyForm allowAgent={tier === 'standard'} /></div></>)}
  </>
}
