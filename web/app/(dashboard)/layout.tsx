import Link from 'next/link'
import { redirect } from 'next/navigation'
import { site } from '@/lib/site'
import { getCurrentUser } from '@/lib/auth'
import { signOut } from '@/app/actions/auth'
import { displayName } from '@/lib/auth/identity'
import { DashboardNav } from '@/components/dashboard/nav'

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
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 pt-4 pb-3">
          <Link href="/dashboard" className="flex items-center gap-2.5 text-[22px] font-semibold tracking-tight">
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--accent)]" />
            {site.name}
            <span className="ml-1 rounded-md border border-[var(--border)] px-2 py-0.5 text-xs font-medium text-[var(--muted)]">控制台</span>
          </Link>
          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-2 text-[15px] text-[var(--muted)] sm:flex">
              <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)]/10 text-sm font-semibold text-[var(--accent)]">
                {name.slice(0, 1).toUpperCase()}
              </span>
              {name}
            </span>
            <form action={signOut}>
              <button className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3.5 py-1.5 text-sm text-[var(--muted)] transition-colors hover:text-[var(--fg)]">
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
