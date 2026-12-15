import Link from 'next/link'
import { site } from '@/lib/site'
export function Footer(){return <footer className="mt-16 border-t border-border"><div className="mx-auto max-w-6xl px-5 py-8 text-sm"><div className="flex flex-wrap justify-between gap-4"><strong>{site.name}</strong><nav className="flex gap-4 text-muted">{site.nav.map(n=><Link key={n.href} href={n.href}>{n.label}</Link>)}</nav></div><p className="mt-5 text-xs text-muted">{site.disclosure}</p><p className="mt-2 text-xs text-muted">© {new Date().getFullYear()} 云梦API · 开发预览</p></div></footer>}
