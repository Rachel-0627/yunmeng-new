'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
export type OpsLink = { href: string; label: string; badge?: number }
const Badge = ({ n }: { n?: number }) => n ? <span aria-label={n + ' 件待处理'} className="rounded-full bg-red-600 px-1.5 text-xs font-semibold leading-5 text-white">{n > 99 ? '99+' : n}</span> : null
/** 后台顶部菜单，按用途分组，标出当前页和待处理的件数。换页面、切回这个标签页时重新取件数。 */
export function OpsNav({ groups, badges }: { groups: { title?: string; items: OpsLink[] }[]; badges: Record<string, number> }) {
  const path = usePathname(), first = useRef(true)
  const [fresh, setFresh] = useState<{ base: typeof badges; now: typeof badges } | null>(null)
  const shown = fresh?.base === badges ? fresh.now : badges // 服务端给了新数字就用新的
  useEffect(() => {
    let on = true
    const load = () => { if (document.visibilityState === 'visible') fetch('/ops-2f8a/todo').then(r => r.ok ? r.json() : null).then(now => { if (on && now) setFresh({ base: badges, now }) }).catch(() => {}) }
    if (first.current) first.current = false; else load()
    document.addEventListener('visibilitychange', load)
    return () => { on = false; document.removeEventListener('visibilitychange', load) }
  }, [path, badges])
  return <nav aria-label="后台菜单" className="mx-auto flex max-w-6xl flex-wrap gap-x-9 px-5">{groups.map((g, i) => <div key={i} role="group" aria-label={g.title} className="flex flex-col justify-end pt-1">
    {g.title && <span aria-hidden className="text-xs text-[var(--muted)]">{g.title}</span>}
    <div className="flex flex-wrap gap-x-5">{g.items.map(n => {
      const on = n.href === '/ops-2f8a' ? path === n.href : path.startsWith(n.href)
      return <Link key={n.href} href={n.href} aria-current={on ? 'page' : undefined} className={'-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 py-2 ' + (on ? 'border-[var(--accent)] font-semibold text-[var(--accent)]' : 'border-transparent text-[var(--muted)] hover:border-[var(--border)] hover:text-[var(--fg)]')}>{n.label}<Badge n={shown[n.href]} /></Link>
    })}</div>
  </div>)}</nav>
}
/** 「邀请与佣金」的五个标签页。 */
export function OpsTabs({ items }: { items: OpsLink[] }) {
  const path = usePathname()
  return <nav aria-label="邀请与佣金" className="mt-6 flex max-w-full gap-1 overflow-x-auto rounded-lg bg-[var(--fg)]/5 p-1 sm:inline-flex">{items.map(n => <Link key={n.href} href={n.href} aria-current={path === n.href ? 'page' : undefined} className={'flex shrink-0 items-center gap-2 rounded-md px-4 py-2 text-[15px] ' + (path === n.href ? 'bg-[var(--bg)] font-semibold shadow-sm' : 'text-[var(--muted)] hover:text-[var(--fg)]')}>{n.label}<Badge n={n.badge} /></Link>)}</nav>
}
