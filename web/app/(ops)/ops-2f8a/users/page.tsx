import { hasOpsAccess } from '@/lib/auth/ops'
import { countUsersForOps, listUsersForOps, OPS_USERS_PAGE_SIZE } from '@/lib/db/queries/ops-users'
import { getCurrentUser } from '@/lib/auth'
import Link from 'next/link'
import { formatMemberNo } from '@/lib/auth/member-no'
import { TierBadge } from '@/components/ops/ui'
import { UserActions } from '@/components/ops/user-actions'

export const metadata = { title: 'ops · users', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

import { formatCny } from '@/lib/money'
const usd = formatCny
const date = (d: Date) => new Date(d).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })

export default async function OpsUsers({ searchParams }: { searchParams: Promise<{ page?: string; q?: string }> }) {
  if (!(await hasOpsAccess())) return null

  const params = await searchParams
  const q = String(params.q ?? '').trim().slice(0, 100)
  const { total, test } = await countUsersForOps(q)
  const pages = Math.max(1, Math.ceil(total / OPS_USERS_PAGE_SIZE))
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(params.page)) || 1))
  const [rows, me] = await Promise.all([listUsersForOps(page, OPS_USERS_PAGE_SIZE, q), getCurrentUser()])

  const pageHref = (p: number) => `/ops-2f8a/users?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`

  return (
    <div className="mx-auto max-w-6xl px-5 py-10">
      <h1 className="text-xl font-semibold">用户</h1>
      <p className="mt-2 text-[var(--muted)]">
        {q ? `找到 ${total} 个账号` : `共 ${total} 个账号`}
        {test > 0 && <span> · 其中 {test} 个是测试账号（<code className="font-mono text-xs">*@test.local</code>）</span>}
      </p>

      <form className="mt-5 flex flex-wrap items-center gap-3">
        <input name="q" defaultValue={q} aria-label="查找用户" placeholder="会员编号、邮箱或用户名" className="w-72 rounded-md border border-[var(--border)] bg-transparent px-3 py-2 text-sm outline-none focus:border-[var(--accent)]" />
        <button className="rounded-md border border-[var(--border)] px-4 py-2 text-sm">查找</button>
        {q && <Link href="/ops-2f8a/users" className="text-sm text-[var(--muted)] underline underline-offset-2">显示全部</Link>}
      </form>

      <div className="mt-6 overflow-x-auto rounded-lg border border-[var(--border)]">
        <table className="w-full min-w-[1100px]">
          <thead className="bg-[var(--card)] text-left text-xs tracking-wide text-[var(--muted)]">
            <tr>
              <th className="px-4 py-3 font-medium">账号</th>
              <th className="px-4 py-3 font-medium">会员编号</th>
              <th className="px-4 py-3 font-medium">等级</th>
              <th className="px-4 py-3 text-right font-medium">余额</th>
              <th className="px-4 py-3 text-right font-medium">充值/发放</th>
              <th className="px-4 py-3 text-right font-medium">已消费</th>
              <th className="px-4 py-3 text-right font-medium">Key</th>
              <th className="px-4 py-3 text-right font-medium">请求</th>
              <th className="px-4 py-3 text-right font-medium">最后活跃</th>
              <th className="px-4 py-3 text-right font-medium">注册</th>
              <th className="px-4 py-3 text-right font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id} className={`border-t border-[var(--border)] align-top ${u.status !== 'active' ? 'opacity-55' : ''}`}>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/ops-2f8a/users/${u.id}`} className="font-mono text-xs underline underline-offset-2 hover:text-[var(--accent)]">
                      {u.email}
                    </Link>
                    {u.role === 'admin' && (
                      <span className="rounded bg-[var(--accent)]/12 px-1.5 py-0.5 font-mono text-[11px] text-[var(--accent)]">管理员</span>
                    )}
                    {u.status !== 'active' && (
                      <span className="rounded bg-red-500/15 px-1.5 py-0.5 font-mono text-[11px] text-red-500">已封禁</span>
                    )}
                  </div>
                </td>
                <td className="whitespace-nowrap px-4 py-3 font-mono text-xs tabular-nums">{u.memberNo ? formatMemberNo(u.memberNo) : '—'}</td>
                <td className="px-4 py-3"><TierBadge tier={u.priceTier} /></td>
                <td className={`px-4 py-3 text-right font-mono tabular-nums ${u.balanceMicroCny <= 0 ? 'text-[var(--muted)]' : ''}`}>
                  {usd(u.balanceMicroCny)}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-[var(--muted)]">{usd(u.toppedUpMicroCny)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{usd(u.spentMicroCny)}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-[var(--muted)]">{u.keyCount}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-[var(--muted)]">{u.requests}</td>
                <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[var(--muted)]">
                  {u.lastUsedAt ? date(u.lastUsedAt) : '从未'}
                </td>
                <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[var(--muted)]">{date(u.createdAt)}</td>
                <td className="px-4 py-3">
                  <UserActions userId={u.id} name={u.email} status={u.status} isSelf={me?.id === u.id} />
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={11} className="px-4 py-8 text-center text-[var(--muted)]">没有找到。会员编号要填完整的 8 位，邮箱和用户名填一部分就行。</td></tr>}
          </tbody>
        </table>
      </div>

      {pages > 1 && (
        <nav aria-label="用户分页" className="mt-4 flex items-center justify-end gap-4 text-sm text-[var(--muted)]">
          {page > 1 && <Link href={pageHref(page - 1)} className="underline underline-offset-2 hover:text-[var(--fg)]">上一页</Link>}
          <span className="tabular-nums">第 {page} / {pages} 页</span>
          {page < pages && <Link href={pageHref(page + 1)} className="underline underline-offset-2 hover:text-[var(--fg)]">下一页</Link>}
        </nav>
      )}

      <p className="mt-3 text-xs leading-5 text-[var(--muted)]">
        「充值/发放」是所有正向流水之和（用户付费 + 你手动发的）。余额 = 全部流水求和，没有余额字段。
        点账号进详情页看按模型用量、流水和 key。手动发放记为 <code className="font-mono">adjustment</code> 类型，和用户真实付费的 <code className="font-mono">topup</code> 分开，对账时能区分。
      </p>
    </div>
  )
}
