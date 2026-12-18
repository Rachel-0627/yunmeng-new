import Link from 'next/link'
import { site } from '@/lib/site'
import { Logo } from '@/components/logo'
import { getCurrentUser } from '@/lib/auth'

/** 未登录显示「登录」(注册入口在登录页里);已登录直接给「进入控制台」 */
export async function Nav() {
  const user = await getCurrentUser().catch(() => null)
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)]/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2.5 whitespace-nowrap text-xl font-semibold tracking-tight">
          <Logo size={30} />
          {site.name}
        </Link>

        <nav className="flex items-center gap-1 text-base flex-wrap justify-end">
          {site.nav.map((i) => (
            <Link
              key={i.href}
              href={i.href}
              className="hidden rounded-md px-3.5 py-2 text-[var(--muted)] sm:inline-block transition-colors hover:text-[var(--fg)]"
            >
              {i.label}
            </Link>
          ))}
          <Link
            href={user ? '/dashboard' : '/login'}
            className="ml-3 whitespace-nowrap rounded-lg bg-[var(--fg)] px-5 py-2 text-[15px] font-medium text-[var(--bg)] transition-opacity hover:opacity-85"
          >
            {user ? '进入控制台' : '登录'}
          </Link>
        </nav>
      </div>
    </header>
  )
}
