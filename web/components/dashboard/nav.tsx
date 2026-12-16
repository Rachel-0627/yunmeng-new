'use client'
/** 控制台顶部导航。当前页用强调色下划线标出,不靠浏览器的焦点框。 */
import Link from 'next/link'
import { usePathname } from 'next/navigation'

export function DashboardNav({ items }: { items: { href: string; label: string }[] }) {
  const path = usePathname()
  const isActive = (href: string) =>
    href === '/dashboard' ? path === '/dashboard' : path === href || path.startsWith(href + '/')
  return (
    <nav className="mx-auto flex max-w-5xl flex-wrap gap-x-8 gap-y-1 px-6">
      {items.map((n) => {
        const active = isActive(n.href)
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active ? 'page' : undefined}
            className={`-mb-px border-b-2 py-3.5 text-base transition-colors outline-none focus-visible:text-[var(--fg)] focus-visible:underline ${
              active
                ? 'border-[var(--accent)] font-medium text-[var(--fg)]'
                : 'border-transparent text-[var(--muted)] hover:border-[var(--border)] hover:text-[var(--fg)]'
            }`}
          >
            {n.label}
          </Link>
        )
      })}
    </nav>
  )
}
