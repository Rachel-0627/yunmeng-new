import Link from 'next/link'
import { partnerEnabled } from '@/lib/partner/rates'
import { CommissionCards, UnlockProgress, commissionView } from '@/components/dashboard/commission'
import { getCurrentUser } from '@/lib/auth'
import { displayName, isPlaceholderEmail } from '@/lib/auth/identity'
import { ensureMemberNo, formatMemberNo } from '@/lib/auth/member-no'
import { site } from '@/lib/site'
import { AccountSecurity } from '@/components/dashboard/account-security'
import { CopyText } from '@/components/dashboard/copy-text'
import { PageHeader, SectionTitle, card } from '@/components/dashboard/ui'

export const metadata = { title: `个人中心 — ${site.name}` }

export default async function Account() {
  const user = await getCurrentUser()
  if (!user) return null
  const memberNo = await ensureMemberNo(user)
  const name = displayName(user)
  const commission = partnerEnabled() ? await commissionView(user) : null
  const label = 'text-sm text-[var(--muted)]', value = 'mt-1 break-all text-base font-medium'

  return (
    <>
      <PageHeader title="个人中心" desc={commission ? '查看你的会员编号、佣金和登录信息。' : '查看你的会员编号和登录信息。'} />

      <div className={`mt-8 ${card} sm:p-6`}>
        <div className="flex items-center gap-4">
          <span aria-hidden className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/10 text-xl font-semibold text-[var(--accent)]">
            {name.slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 break-all text-lg font-semibold">{name}</span>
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

      {commission && <>
        <div className="mt-12 flex items-baseline justify-between gap-4"><SectionTitle>邀请佣金</SectionTitle><Link href="/dashboard/referral" className="shrink-0 whitespace-nowrap text-sm font-medium text-[var(--accent)] hover:underline">查看明细和提现 →</Link></div>
        {commission.invited === 0 && !commission.last ? <p className={`mt-5 ${card} text-[15px] text-[var(--muted)]`}>还没有好友注册。分享你的邀请链接，好友消费后你能拿到佣金。</p>
          : <><UnlockProgress view={commission} /><CommissionCards view={commission} /></>}
      </>}

      <SectionTitle className="mt-12">账号与安全</SectionTitle>
      <AccountSecurity email={isPlaceholderEmail(user.email) ? null : user.email} username={user.username} hasPassword={!!user.passwordHash} />
    </>
  )
}
