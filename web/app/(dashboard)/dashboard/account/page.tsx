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
  const label = 'text-sm text-[var(--muted)]', value = 'mt-1 break-all text-base font-medium'

  return (
    <>
      <PageHeader title="个人中心" desc="查看你的会员编号和登录信息。" />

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

      <SectionTitle className="mt-12">账号与安全</SectionTitle>
      <AccountSecurity email={isPlaceholderEmail(user.email) ? null : user.email} username={user.username} hasPassword={!!user.passwordHash} />
    </>
  )
}
