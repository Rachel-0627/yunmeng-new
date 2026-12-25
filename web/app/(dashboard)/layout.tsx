import Link from 'next/link'
import { redirect } from 'next/navigation'
import { site } from '@/lib/site'
import { getCurrentUser } from '@/lib/auth'
import { signOut } from '@/app/actions/auth'
import { displayName } from '@/lib/auth/identity'
import { SideNav, MobileNav, type NavGroup } from '@/components/dashboard/nav'
import { SupportEmail } from '@/components/support-email'
import { effectiveTier, MEMBER_LABEL, partnerEnabled } from '@/lib/pricing/tiers'
import { Logo } from '@/components/logo'

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  // 鉴权只在这一处做,子页面不用重复判断
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // 渠道不参与邀请；通过邀请注册的用户不显示代理/渠道入口
  const earn = partnerEnabled() ? [
    ...(user.priceTier !== 'channel' ? [{ href: '/dashboard/referral', label: '邀请返佣' }] : []),
    ...(!user.invitedBy ? [{ href: '/dashboard/partner', label: user.priceTier === 'standard' ? '成为代理 / 渠道' : '代理与渠道' }] : []),
  ] : []
  const groups: NavGroup[] = [
    {
      items: [
        { href: '/dashboard', label: '概览' },
        { href: '/dashboard/keys', label: 'API 密钥' },
        { href: '/dashboard/billing', label: '账单' },
      ],
    },
    {
      title: '资源',
      items: [
        { href: '/dashboard/pricing', label: '模型价格' },
        { href: '/docs', label: '接入说明' },
      ],
    },
    ...(earn.length ? [{ title: '合作', items: earn }] : []),
    ...(user.role === 'admin' ? [{ title: '管理', items: [{ href: '/ops-2f8a', label: '运营后台' }] }] : []),
    { title: '账号', items: [{ href: '/dashboard/account', label: '个人中心' }] },
  ]
  const name = displayName(user)

  return (
    <div className="min-h-screen bg-[var(--card)] lg:flex">
      {/* 大屏:左侧栏 */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg)] lg:flex">
        <Link href="/dashboard" className="flex h-16 items-center gap-2.5 border-b border-[var(--border)] px-5 text-[20px] font-bold tracking-tight">
          <Logo size={30} />
          {site.name}
        </Link>
        <div className="flex-1 overflow-y-auto px-3 py-5">
          <SideNav groups={groups} />
        </div>
        <div className="flex items-center gap-3 border-t border-[var(--border)] px-5 py-4">
          <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/10 text-sm font-semibold text-[var(--accent)]">
            {name.slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-[var(--fg)]" title={name}>{name}</span>
            <span className="block text-[13px] text-[var(--muted)]">{MEMBER_LABEL[effectiveTier(user)]}</span>
          </span>
          <form action={signOut}>
            <button className="text-sm text-[var(--muted)] hover:text-[var(--fg)]">退出</button>
          </form>
        </div>
      </aside>

      {/* 小屏:顶栏 + 横向标签 */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)] lg:hidden">
        <div className="flex h-14 items-center justify-between px-5">
          <Link href="/dashboard" className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <Logo size={26} />
            {site.name}
          </Link>
          <form action={signOut}>
            <button className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--muted)]">退出登录</button>
          </form>
        </div>
        <MobileNav items={groups.flatMap((g) => g.items)} />
      </header>

      <main className="min-w-0 flex-1">
        <div className="mx-auto max-w-5xl px-5 py-8 sm:px-8 lg:py-10">
          {children}
          <p className="mt-12 text-sm text-[var(--muted)]">需要帮助？联系 <SupportEmail /></p>
        </div>
      </main>
    </div>
  )
}
