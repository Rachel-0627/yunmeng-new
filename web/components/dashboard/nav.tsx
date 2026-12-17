'use client'
/**
 * 控制台顶部标签栏。
 * 每个标签带图标、留足点击区域;当前页用浅绿底 + 绿色文字 + 底部绿条标出,一眼能看出是可切换的标签页。
 */
import Link from 'next/link'
import { usePathname } from 'next/navigation'

const ICONS: Record<string, React.ReactNode> = {
  '/dashboard': <path d="M3 13h8V3H3zm10 8h8V11h-8zM3 21h8v-6H3zm10-18v6h8V3z" />,
  '/dashboard/keys': <><circle cx="8" cy="15" r="4" /><path d="M10.8 12.2 20 3m-3 3 3 3m-6 0 2 2" /></>,
  '/dashboard/usage': <path d="M3 3v18h18M7 15l4-4 3 3 5-6" />,
  '/dashboard/billing': <path d="M3 6h18v12H3zM3 10h18M7 15h3" />,
  '/ops-2f8a': <path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" />,
}

export function DashboardNav({ items }: { items: { href: string; label: string }[] }) {
  const path = usePathname()
  const isActive = (href: string) =>
    href === '/dashboard' ? path === '/dashboard' : path === href || path.startsWith(href + '/')
  return (
    <nav aria-label="控制台" className="-mb-px flex gap-2 overflow-x-auto">
      {items.map((n) => {
        const active = isActive(n.href)
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active ? 'page' : undefined}
            className={`group relative flex shrink-0 items-center gap-2 px-4 pt-3 pb-4 text-[19px] sm:gap-2.5 sm:px-5 sm:pt-3.5 sm:pb-5 sm:text-[24px] transition-colors outline-none focus-visible:text-[var(--fg)] ${
              active ? 'font-bold text-[var(--accent)]' : 'font-semibold text-[var(--fg)]/70 hover:text-[var(--fg)]'
            }`}
          >
            <span
              aria-hidden
              className={`absolute inset-x-1 top-0 bottom-3 -z-10 rounded-xl transition-colors ${
                active ? 'bg-[var(--accent)]/[0.09]' : 'group-hover:bg-[var(--card)]'
              }`}
            />
            <svg aria-hidden viewBox="0 0 24 24" className="h-6 w-6 fill-none stroke-current stroke-[1.8] [stroke-linecap:round] [stroke-linejoin:round]">
              {ICONS[n.href]}
            </svg>
            {n.label}
            <span
              aria-hidden
              className={`absolute inset-x-3 bottom-0 h-1 rounded-t-full ${active ? 'bg-[var(--accent)]' : 'bg-transparent'}`}
            />
          </Link>
        )
      })}
    </nav>
  )
}
