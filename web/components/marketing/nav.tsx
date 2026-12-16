import Link from 'next/link'
import { site } from '@/lib/site'

export function Nav() {
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)]/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-6">
        <Link href="/" className="flex items-center gap-2.5 text-xl font-semibold tracking-tight">
          <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--accent)]" />
          {site.name}
        </Link>

        <nav className="flex items-center gap-1 text-base flex-wrap justify-end">
          {site.nav.map((i) => (
            <Link
              key={i.href}
              href={i.href}
              className="rounded-md px-3.5 py-2 text-[var(--muted)] transition-colors hover:text-[var(--fg)]"
            >
              {i.label}
            </Link>
          ))}
          <Link
            href="/register"
            className="ml-3 rounded-lg bg-[var(--fg)] px-4 py-2 text-[15px] font-medium text-[var(--bg)] transition-opacity hover:opacity-85"
          >
            注册
          </Link>
        </nav>
      </div>
    </header>
  )
}
