import Link from 'next/link'
import { hasOpsAccess } from '@/lib/auth/ops'
import { fundSafety, business, userStats, orderStats } from '@/lib/db/queries/ops'
import { opsTodo, type OpsTodo } from '@/lib/db/queries/ops-todo'

export const metadata = { title: 'ops', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

import { formatCny } from '@/lib/money'
const money = formatCny

function Card({ label, value, hint, warn }: { label: string; value: string; hint?: string; warn?: boolean }) {
  return (
    <div className={`rounded-lg border p-5 ${warn ? 'border-red-500/40 bg-red-500/[0.04]' : 'border-[var(--border)]'}`}>
      <div className="text-xs tracking-wide text-[var(--muted)]">{label}</div>
      <div className={`mt-2 font-mono text-2xl font-semibold ${warn ? 'text-red-500' : ''}`}>{value}</div>
      {hint && <div className="mt-2 text-xs leading-5 text-[var(--muted)]">{hint}</div>}
    </div>
  )
}

function Pending({ what, why }: { what: string; why: string }) {
  return (
    <div className="rounded-lg border border-dashed border-[var(--border)] p-5">
      <div className="text-xs tracking-wide text-[var(--muted)]">{what}</div>
      <div className="mt-2 font-mono text-2xl font-semibold text-[var(--muted)]">—</div>
      <div className="mt-2 text-xs leading-5 text-[var(--muted)]">{why}</div>
    </div>
  )
}

function Todo({ todo }: { todo: OpsTodo }) {
  const items = [
    { n: todo.payouts, label: '笔提现等你打款', href: '/ops-2f8a/partners' },
    { n: todo.applications, label: '个会员申请等审核', href: '/ops-2f8a/partners' },
    { n: todo.flagged, label: '个可疑邀请等判断', href: '/ops-2f8a/partners' },
    { n: todo.tokenReviews, label: '笔按 Token 的扣款待核对', href: '/ops-2f8a/reviews' },
    { n: todo.unitReviews, label: '笔图片、视频、音频扣款待核对', href: '/ops-2f8a/reviews#units' },
  ].filter((i) => i.n > 0)
  return (
    <section>
      <h2 className="mt-8 text-lg font-semibold">🔔 待办</h2>
      {items.length === 0 ? <p className="mt-3 text-sm text-[var(--muted)]">没有要处理的事。</p> : (
        <ul className="mt-4 grid gap-3 sm:grid-cols-2">
          {items.map((i) => (
            <li key={i.label}>
              <Link href={i.href} className="flex items-center justify-between gap-3 rounded-lg border border-red-500/40 bg-red-500/[0.04] px-5 py-3.5 hover:border-red-500">
                <span><b className="mr-1 text-lg tabular-nums text-red-600">{i.n}</b>{i.label}</span>
                <span className="shrink-0 text-sm text-[var(--muted)]">去处理 →</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export default async function Ops() {
  if (!(await hasOpsAccess())) return null

  const [funds, today, month, usersAgg, orders, todo] = await Promise.all([
    fundSafety(), business(0), business(30), userStats(), orderStats(), opsTodo(),
  ])

  return (
    <div className="mx-auto max-w-6xl px-5 py-10">
      <h1 className="text-xl font-semibold">经营总览</h1>
      <Todo todo={todo} />

      <h2 className="mt-8 text-lg font-semibold">💰 资金安全</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Card
          label="账面差额（非可提现金额）"
          value={money(funds.disposableMicro)}
          hint="= 已收现金 − 用户未消耗余额。老站迁来和手动发放的余额没有对应的收款，会让它变小，甚至是负数"
        />
        <Card label="已收现金" value={money(funds.cashMicro)} hint={`已兑换卡密 ${money(funds.cardMicro)}（按面额，卖出还没兑换的不算）+ 在线支付 ${money(funds.orderMicro)}`} />
        <Card label="用户未消耗余额" value={money(funds.owedMicro)} hint={`累计进账里，老站迁来 ${money(funds.migratedMicro)}，手动发放 ${money(funds.grantedMicro)}`} />
      </div>

      <h2 className="mt-10 text-lg font-semibold">📈 经营</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-4">
        <Card label="今日营收" value={money(today.revenue)} hint={`${today.requests} 次请求`} />
        <Card label="今日毛利" value={money(today.grossMicro)} hint={`毛利率 ${today.grossPct.toFixed(1)}%`} />
        <Card label="30 日营收" value={money(month.revenue)} hint={`成本 ${money(month.cost)}`} />
        <Card label="30 日毛利" value={money(month.grossMicro)} hint={`毛利率 ${month.grossPct.toFixed(1)}%`} />
      </div>
      <p className="mt-3 text-xs text-[var(--muted)]">
        包括按 Token 和按张、按秒的消费，已减去补退；成本按进货价算。今日从北京时间 0 点开始。
      </p>

      <h2 className="mt-10 text-lg font-semibold">👤 用户</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-4">
        <Card label="总用户" value={String(usersAgg.total)} />
        <Card label="近 7 日新增" value={String(usersAgg.new7d)} />
        <Card label="付费用户" value={String(usersAgg.paying)} hint="兑换过卡密或在线付过款" />
        <Card label="付费转化率" value={`${usersAgg.conversionPct.toFixed(1)}%`} />
      </div>

      <h2 className="mt-10 text-lg font-semibold">💳 在线支付订单</h2>
      {orders.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--muted)]">还没有在线支付订单。卡密充值在「卡密」页看。</p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-[var(--border)]">
          <table className="w-full text-sm">
            <thead className="bg-[var(--card)] text-left text-xs text-[var(--muted)]">
              <tr><th className="px-4 py-3">状态</th><th className="px-4 py-3 text-right">笔数</th><th className="px-4 py-3 text-right">金额</th></tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.status} className="border-t border-[var(--border)]">
                  <td className="px-4 py-3 font-mono text-xs">{o.status}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{o.count}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">¥{(o.fen / 100).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="mt-10 text-lg font-semibold">⏳ 还没接上的</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Pending what="📦 上游备货天数" why="需要 new-api 接上真实上游后,才能读到上游余额和日均消耗" />
        <Pending what="🔌 渠道健康" why="需要 ops/channel-health 探测脚本 + VPS 上的 new-api 渠道配置" />
        <Pending what="⚠️ 拒付率" why="需要支付商接通并产生真实交易后才有数据" />
      </div>
    </div>
  )
}
