import Link from 'next/link'
import { site } from '@/lib/site'
import { SupportEmail } from '@/components/support-email'
export function Footer(){return <footer className="border-t border-border"><div className="mx-auto max-w-6xl px-6 py-10 text-[15px]"><div className="flex flex-wrap justify-between gap-4"><strong>{site.name}</strong><nav className="flex gap-4 text-muted">{site.nav.map(n=><Link key={n.href} href={n.href}>{n.label}</Link>)}</nav></div><p className="mt-5 text-sm text-muted">联系我们：<SupportEmail /></p><p className="mt-2 text-xs text-muted">{site.disclosure}</p><p className="mt-2 text-xs text-muted">© {new Date().getFullYear()} 云梦API</p></div></footer>}
