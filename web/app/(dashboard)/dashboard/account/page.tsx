import { getCurrentUser } from '@/lib/auth'
import { displayName, isPlaceholderEmail } from '@/lib/auth/identity'
import { ensureMemberNo, formatMemberNo } from '@/lib/auth/member-no'
import { effectiveTier, MEMBER_LABEL, partnerEnabled } from '@/lib/pricing/tiers'
import { CommissionCards, UnlockProgress, commissionView } from '@/components/dashboard/commission'
import { TierCards } from '@/components/dashboard/tier-cards'
import { SupportEmail } from '@/components/support-email'
import Link from 'next/link'
import { site } from '@/lib/site'
import { AccountSecurity } from '@/components/dashboard/account-security'
import { CopyText } from '@/components/dashboard/copy-text'
import { PageHeader, SectionTitle, card } from '@/components/dashboard/ui'

export const metadata = { title: `个人中心 — ${site.name}` }
const more = 'shrink-0 whitespace-nowrap text-sm font-medium text-[var(--accent)] hover:underline'

const BADGE = {
  standard: 'border border-[var(--border)] bg-[var(--card)] text-[var(--muted)]',
  agent: 'bg-[var(--accent)]/10 text-[var(--accent)]',
  channel: 'bg-[var(--fg)] text-[var(--bg)]',
}

export default async function Account() {
  const user = await getCurrentUser()
  if (!user) return null
  const memberNo = await ensureMemberNo(user)
  const name = displayName(user), tier = effectiveTier(user), on = partnerEnabled()
  const commission = on && tier !== 'channel' ? await commissionView(user) : null
  const since = tier !== 'standard' && user.tierSince ? user.tierSince.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' }) : null
  const line = tier === 'channel' ? (since ? since + ' 成为企业合作客户' : '按企业合作价计费') : tier === 'agent' ? (since ? since + ' 成为高级会员 · 长期有效' : '高级会员 · 长期有效') : (user.invitedBy && on ? '通过好友邀请加入 · ' : '') + '按标准会员价计费'
  const label = 'text-sm text-[var(--muted)]', value = 'mt-1 break-all text-base font-medium'

  return (
    <>
      <PageHeader title="个人中心" desc={commission ? '查看你的会员等级、佣金和登录信息。' : '查看你的会员等级、会员编号和登录信息。'} />

      <div className={`mt-8 ${card} sm:p-6`}>
        <div className="flex items-center gap-4">
          <span aria-hidden className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/10 text-xl font-semibold text-[var(--accent)]">
            {name.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="break-all text-lg font-semibold">{name}</span>
              <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-medium ${BADGE[tier]}`}>{MEMBER_LABEL[tier]}</span>
            </div>
            <p className="mt-1 text-[15px] text-[var(--muted)]">{line}</p>
          </div>
        </div>
        <dl className="mt-5 grid gap-x-8 gap-y-4 border-t border-[var(--border)] pt-5 sm:grid-cols-3">
          <div>
            <dt className={label}>会员编号</dt>
            <dd className={`${value} flex items-center gap-3 tabular-nums`}>{formatMemberNo(memberNo)}<CopyText value={memberNo} label="复制会员编号" /></dd>
          </div>
          <div>
            <dt className={label}>登录账号</dt>
            <dd className={value}>{name}</dd>
          </div>
          <div>
            <dt className={label}>注册日期</dt>
            <dd className={`${value} tabular-nums`}>{user.createdAt.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })}</dd>
          </div>
        </dl>
        <p className="mt-5 text-sm text-[var(--muted)]">联系客服时报会员编号就能找到你的账号。编号不能用来登录。</p>
      </div>

      {on && tier === 'channel' && <>
        <div className="mt-12 flex items-baseline justify-between gap-4"><SectionTitle>企业合作</SectionTitle><Link href="/dashboard/pricing" className={more}>查看我的价格 →</Link></div>
        <div className={`mt-5 ${card} text-[15px] leading-7`}>你的调用按企业合作价扣费，具体以合作约定为准。要调整用量或续约，请联系你的对接人，或发邮件到 <SupportEmail />。</div>
      </>}
      {on && tier !== 'channel' && !user.invitedBy && <>
        <div className="mt-12 flex items-baseline justify-between gap-4"><SectionTitle>会员等级</SectionTitle><Link href="/dashboard/pricing" className={more}>查看我的价格 →</Link></div>
        <TierCards userId={user.id} tier={tier} />
      </>}
      {commission && <>
        <div className="mt-12 flex items-baseline justify-between gap-4"><SectionTitle>邀请佣金</SectionTitle><Link href="/dashboard/referral" className={more}>查看明细和提现 →</Link></div>
        {commission.invited === 0 && !commission.last ? <p className={`mt-5 ${card} text-[15px] text-[var(--muted)]`}>还没有好友注册。分享你的邀请链接，好友消费后你能拿到佣金。</p>
          : <><UnlockProgress view={commission} /><CommissionCards view={commission} /></>}
      </>}

      <SectionTitle className="mt-12">账号与安全</SectionTitle>
      <AccountSecurity email={isPlaceholderEmail(user.email) ? null : user.email} username={user.username} hasPassword={!!user.passwordHash} />
    </>
  )
}
