import Link from 'next/link'
import { site } from '@/lib/site'
import { SupportEmail } from '@/components/support-email'
import { Logo } from '@/components/logo'

/** 登录/注册:浅网格背景 + 居中白卡片,和首页 D 网格工程风一致 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[var(--card)] px-5 py-16">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'linear-gradient(var(--border) 1px, transparent 1px), linear-gradient(90deg, var(--border) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
          maskImage: 'radial-gradient(ellipse 60% 55% at 50% 40%, #000 20%, transparent 80%)',
          WebkitMaskImage: 'radial-gradient(ellipse 60% 55% at 50% 40%, #000 20%, transparent 80%)',
          opacity: 0.8,
        }}
      />
      <Link href="/" className="relative mb-8 flex items-center gap-2.5 text-2xl font-bold tracking-tight">
        <Logo size={36} />
        {site.name}
      </Link>
      <div className="relative w-full max-w-[420px] rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-8 shadow-[0_20px_50px_-25px_rgba(15,17,21,.25)]">
        {children}
      </div>
      <Link href="/" className="relative mt-6 text-sm text-[var(--muted)] hover:text-[var(--fg)]">
        ← 返回首页
      </Link>
      <p className="relative mt-3 text-sm text-[var(--muted)]">无法登录？联系 <SupportEmail /></p>
    </div>
  )
}
