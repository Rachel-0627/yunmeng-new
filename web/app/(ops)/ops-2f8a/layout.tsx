import Link from 'next/link'
import { opsAccessState } from '@/lib/auth/ops'
import { opsAlerts } from '@/lib/gateway/alerts'
import { AlertBanner } from '@/components/ops/alert-banner'

const NAV = [
  { href: '/ops-2f8a', label: '总览' },
  { href: '/ops-2f8a/models', label: '模型目录' },
  { href: '/ops-2f8a/reviews', label: '异常对账' },
  { href: '/ops-2f8a/connect', label: '快速连接 ChatGPT' },
  { href: '/ops-2f8a/routes', label: '路由绑定' },
  { href: '/ops-2f8a/groups', label: '产品分组' },
  { href: '/ops-2f8a/pricing', label: '人民币定价' },
  { href: '/ops-2f8a/units', label: '按张/按秒' },
  { href: '/ops-2f8a/cards', label: '卡密' },
  { href: '/ops-2f8a/users', label: '用户' },
]

/** 布局只负责拒绝提示和导航；各子页面必须在查询前独立鉴权，防止 RSC 数据泄漏 */
export default async function OpsLayout({ children }: { children: React.ReactNode }) {
  const state = await opsAccessState()

  if (state !== 'ok') {
    return (
      <div className="mx-auto max-w-md px-5 py-40 text-center">
        <h1 className="text-xl font-semibold">运营后台</h1>
        {state === 'anonymous' ? (
          <>
            <p className="mt-3 text-[var(--muted)]">请先用管理员账号登录。</p>
            <Link
              href="/login"
              className="mt-6 inline-block rounded-md bg-[var(--accent)] px-5 py-2.5 font-medium text-white"
            >
              去登录
            </Link>
          </>
        ) : (
          <>
            <p className="mt-3 leading-7 text-[var(--muted)]">
              当前账号不是管理员。在项目目录里跑一次授权命令,然后刷新本页:
            </p>
            <code className="mt-4 block rounded-md border border-[var(--border)] bg-[var(--card)] px-4 py-3 text-left font-mono text-[14px]">
              npm run ops:grant 你的邮箱
            </code>
          </>
        )}
      </div>
    )
  }

  // 提醒查询失败不能让整个后台打不开
  const alerts = await opsAlerts().catch(() => null)

  return (
    <div className="min-h-screen">
      <header className="border-b border-[var(--border)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
          <span className="font-mono text-[var(--muted)]">云梦API · 运营后台</span>
          <Link href="/dashboard" className="text-[var(--muted)] hover:text-[var(--fg)]">
            ← 回控制台
          </Link>
        </div>
        <nav className="mx-auto flex flex-wrap max-w-6xl gap-6 px-5">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className="-mb-px border-b-2 border-transparent py-2.5 text-[var(--muted)] hover:border-[var(--border)] hover:text-[var(--fg)]"
            >
              {n.label}
              {n.href.endsWith('/reviews') && !!alerts?.manual && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-medium text-white">{alerts.manual}</span>}
            </Link>
          ))}
        </nav>
      </header>
      {alerts && <AlertBanner alerts={alerts} />}
      {children}
    </div>
  )
}
