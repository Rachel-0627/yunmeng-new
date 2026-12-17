import Link from 'next/link'
import { redirect } from 'next/navigation'
import { site } from '@/lib/site'
import { getCurrentUser } from '@/lib/auth'
import { signOut } from '@/app/actions/auth'
import { displayName } from '@/lib/auth/identity'
import { DashboardNav } from '@/components/dashboard/nav'
import { Logo } from '@/components/logo'

const NAV = [
  { href: '/dashboard', label: '概览' },
  { href: '/dashboard/keys', label: 'API 密钥' },
  { href: '/dashboard/usage', label: '用量' },
  { href: '/dashboard/billing', label: '账单' },
]

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  // 鉴权只在这一处做,子页面不用重复判断
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const items = [...NAV, ...(user.role === 'admin' ? [{ href: '/ops-2f8a', label: '运营后台' }] : [])]

  const name = displayName(user)

  return (
    <div className="min-h-screen bg-[var(--card)]">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 pt-6 pb-3">
          <Link href="/dashboard" className="flex items-center gap-3 text-[24px] font-extrabold tracking-tight sm:text-[32px]">
            <Logo size={40} className="h-8 w-8 sm:h-10 sm:w-10" />
            {site.name}
            <span className="ml-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[15px] font-medium text-[var(--muted)]">控制台</span>
          </Link>
          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-2.5 text-base text-[var(--muted)] sm:flex">
              <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent)]/10 text-[15px] font-semibold text-[var(--accent)]">
                {name.slice(0, 1).toUpperCase()}
              </span>
              {name}
            </span>
            <form action={signOut}>
              <button className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-4 py-2 text-[15px] text-[var(--muted)] transition-colors hover:text-[var(--fg)]">
                退出登录
              </button>
            </form>
          </div>
        </div>
        <div className="mx-auto max-w-6xl px-4">
          <DashboardNav items={items} />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-10">{children}</main>
    </div>
  )
}
