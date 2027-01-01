import Link from 'next/link'
import { opsAccessState } from '@/lib/auth/ops'
import { OpsNav } from '@/components/ops/ops-nav'
import { navBadges, opsTodo } from '@/lib/db/queries/ops-todo'

export const metadata = { title: { default: '运营后台', template: '%s · 运营后台' }, robots: { index: false, follow: false } }

const NAV = [
  { items: [{ href: '/ops-2f8a', label: '总览' }, { href: '/ops-2f8a/reviews', label: '异常对账' }] },
  { title: '用户', items: [{ href: '/ops-2f8a/users', label: '用户' }, { href: '/ops-2f8a/partners', label: '邀请与佣金' }, { href: '/ops-2f8a/cards', label: '卡密' }] },
  { title: '模型与价格', items: [{ href: '/ops-2f8a/models', label: '模型目录' }, { href: '/ops-2f8a/prices', label: '模型售价' }, { href: '/ops-2f8a/units', label: '按张/按秒' }] },
  { title: '线路', items: [{ href: '/ops-2f8a/connect', label: '上游连接' }, { href: '/ops-2f8a/routes', label: '路由绑定' }, { href: '/ops-2f8a/groups', label: '产品分组' }] },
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

  const badges = navBadges(await opsTodo())
  return (
    <div className="min-h-screen">
      <header className="border-b border-[var(--border)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
          <span className="font-mono text-[var(--muted)]">云梦API · 运营后台</span>
          <Link href="/dashboard" className="text-[var(--muted)] hover:text-[var(--fg)]">
            ← 回控制台
          </Link>
        </div>
        <OpsNav groups={NAV} badges={badges} />
      </header>
      {children}
    </div>
  )
}
