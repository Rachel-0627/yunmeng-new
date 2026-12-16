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

  return (
    <div className="min-h-screen">
      <header className="border-b border-[var(--border)]">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 pt-5 pb-2">
          <Link href="/dashboard" className="flex items-center gap-2.5 text-xl font-semibold tracking-tight">
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--accent)]" />
            {site.name}
          </Link>
          <div className="flex items-center gap-5">
            <span className="hidden text-sm text-[var(--muted)] sm:inline">{displayName(user)}</span>
            <form action={signOut}>
              <button className="rounded-md border border-[var(--border)] px-3.5 py-1.5 text-sm text-[var(--muted)] transition-colors hover:text-[var(--fg)]">
                退出登录
              </button>
            </form>
          </div>
        </div>
        <DashboardNav items={items} />
      </header>
      <main className="mx-auto max-w-5xl px-6 py-12">{children}</main>
    </div>
  )
}
