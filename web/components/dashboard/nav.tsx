'use client'
/**
 * 控制台侧边导航(参考 OpenAI / DeepSeek 开放平台的左侧栏布局)。
 * 大屏固定在左侧;小屏收成顶部一行可横向滑动的标签。
 */
import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

export type NavItem = { href: string; label: string }
export type NavGroup = { title?: string; items: NavItem[] }

const ICONS: Record<string, React.ReactNode> = {
  '/dashboard': <path d="M3 13h8V3H3zm10 8h8V11h-8zM3 21h8v-6H3zm10-18v6h8V3z" />,
  '/dashboard/keys': <><circle cx="8" cy="15" r="4" /><path d="M10.8 12.2 20 3m-3 3 3 3m-6 0 2 2" /></>,
  '/dashboard/billing': <path d="M3 6h18v12H3zM3 10h18M7 15h3" />,
  '/dashboard/account': <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" /></>,
  '/dashboard/pricing': <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01" />,
  '/dashboard/referral': <><circle cx="9" cy="8" r="4" /><path d="M2 21c0-4 3-6 7-6s7 2 7 6M19 8v6m-3-3h6" /></>,
  '/dashboard/partner': <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />,
  '/docs': <path d="M4 4h11l5 5v11H4zM14 4v6h6M8 13h8M8 17h5" />,
  '/ops-2f8a': <path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" />,
}

function Icon({ href }: { href: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-[18px] w-[18px] shrink-0 fill-none stroke-current stroke-[1.8] [stroke-linecap:round] [stroke-linejoin:round]">
      {ICONS[href]}
    </svg>
  )
}

function useActive() {
  const path = usePathname()
  return (href: string) => (href === '/dashboard' ? path === '/dashboard' : path === href || path.startsWith(href + '/'))
}

export function SideNav({ groups }: { groups: NavGroup[] }) {
  const isActive = useActive()
  return (
    <nav aria-label="控制台" className="space-y-6">
      {groups.map((g, i) => (
        <div key={i}>
          {g.title && <div className="mb-1.5 px-3 text-[13px] font-medium text-[var(--muted)]">{g.title}</div>}
          <ul className="space-y-0.5">
            {g.items.map((n) => {
              const active = isActive(n.href)
              return (
                <li key={n.href}>
                  <Link
                    href={n.href}
                    aria-current={active ? 'page' : undefined}
                    className={`flex h-10 items-center gap-3 rounded-lg px-3 text-[15px] transition-colors ${
                      active
                        ? 'bg-[var(--accent)]/10 font-semibold text-[var(--accent)]'
                        : 'font-medium text-[var(--fg)]/75 hover:bg-[var(--card)] hover:text-[var(--fg)]'
                    }`}
                  >
                    <Icon href={n.href} />
                    {n.label}
                  </Link>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </nav>
  )
}

export function MobileNav({ items }: { items: NavItem[] }) {
  const isActive = useActive()
  const path = usePathname()
  const nav = useRef<HTMLElement>(null)
  // 菜单一屏放不下，把当前页的标签滑到看得见的位置
  useEffect(() => {
    const el = nav.current, tab = el?.querySelector<HTMLElement>('[aria-current=page]')
    if (el && tab) el.scrollLeft = tab.offsetLeft - (el.clientWidth - tab.offsetWidth) / 2
  }, [path])
  return (
    <nav aria-label="控制台" ref={nav} className="relative -mb-px flex gap-1 overflow-x-auto px-4">
      {items.map((n) => {
        const active = isActive(n.href)
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active ? 'page' : undefined}
            className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-[15px] ${
              active ? 'border-[var(--accent)] font-semibold text-[var(--accent)]' : 'border-transparent font-medium text-[var(--fg)]/70'
            }`}
          >
            <Icon href={n.href} />
            {n.label}
          </Link>
        )
      })}
    </nav>
  )
}
