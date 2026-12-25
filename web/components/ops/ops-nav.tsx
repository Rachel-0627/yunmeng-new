'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
export type OpsLink = { href: string; label: string; badge?: number }
/** 后台顶部菜单，标出当前页。 */
export function OpsNav({ items }: { items: OpsLink[] }) {
  const path = usePathname()
  return <nav className="mx-auto flex max-w-6xl flex-wrap gap-x-6 px-5">{items.map(n => {
    const on = n.href === '/ops-2f8a' ? path === n.href : path.startsWith(n.href)
    return <Link key={n.href} href={n.href} aria-current={on ? 'page' : undefined} className={'-mb-px whitespace-nowrap border-b-2 py-2.5 ' + (on ? 'border-[var(--accent)] font-semibold text-[var(--accent)]' : 'border-transparent text-[var(--muted)] hover:border-[var(--border)] hover:text-[var(--fg)]')}>{n.label}</Link>
  })}</nav>
}
/** 「会员与佣金」的五个标签页。 */
export function OpsTabs({ items }: { items: OpsLink[] }) {
  const path = usePathname()
  return <nav aria-label="会员与佣金" className="mt-6 flex max-w-full gap-1 overflow-x-auto rounded-lg bg-[var(--fg)]/5 p-1 sm:inline-flex">{items.map(n => <Link key={n.href} href={n.href} aria-current={path === n.href ? 'page' : undefined} className={'flex shrink-0 items-center gap-2 rounded-md px-4 py-2 text-[15px] ' + (path === n.href ? 'bg-[var(--bg)] font-semibold shadow-sm' : 'text-[var(--muted)] hover:text-[var(--fg)]')}>{n.label}{!!n.badge && <span className="rounded-full bg-red-600 px-1.5 text-xs font-semibold leading-5 text-white">{n.badge}</span>}</Link>)}</nav>
}
