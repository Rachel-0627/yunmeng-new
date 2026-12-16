import Link from 'next/link'
import { site } from '@/lib/site'
export function Footer(){return <footer className="border-t border-border"><div className="mx-auto max-w-5xl px-6 py-10 text-[15px]"><div className="flex flex-wrap justify-between gap-4"><strong>{site.name}</strong><nav className="flex gap-4 text-muted">{site.nav.map(n=><Link key={n.href} href={n.href}>{n.label}</Link>)}</nav></div><p className="mt-5 text-xs text-muted">{site.disclosure}</p><p className="mt-2 text-xs text-muted">© {new Date().getFullYear()} 云梦API · 开发预览</p></div></footer>}
