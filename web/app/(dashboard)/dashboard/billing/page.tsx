import { site } from '@/lib/site'
import { getCurrentUser } from '@/lib/auth'
import { getBalanceMicroCny } from '@/lib/credits'
import { listLedger, listOrders } from '@/lib/db/queries/ledger'
import { Topup } from '@/components/dashboard/topup'
import { cardShopUrl } from '@/lib/card-shop'
import { LowBalance } from '@/components/dashboard/low-balance'

export const metadata = { title: `账单 — ${site.name}` }

import { formatCny } from '@/lib/money'
const money = formatCny
const fmtDate = (d: Date | null) =>
  d ? new Date(d).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' }) : '—'

const LABEL: Record<string, string> = {
  topup: '充值入账',
  usage: '模型消费',
  refund: '退款',
  adjustment: '额度调整',
}

export default async function Billing() {
  const user = await getCurrentUser()
  if (!user) return null
  const [balance, ledger, orders] = await Promise.all([
    getBalanceMicroCny(user.id),
    listLedger(user.id, 100),
    listOrders(user.id, 50),
  ])
  const pending = orders.filter((o) => o.status === 'pending')

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">账单</h1>
      <div className="mt-6"><LowBalance balanceMicroCny={balance} /></div>

      <div className="mt-6 rounded-lg border border-[var(--border)] p-5">
        <div className="text-xs tracking-wide text-[var(--muted)]">当前余额</div>
        <div className="mt-2 font-mono text-4xl font-semibold tabular-nums">{money(balance)}</div>
      </div>

      <h2 className="mt-10 text-lg font-semibold">卡密充值</h2>
      <div className="mt-4">
        <Topup shopUrl={cardShopUrl()} />
      </div>

      {pending.length > 0 && (
        <p className="mt-6 rounded-md border border-[var(--border)] bg-[var(--card)] px-4 py-3 text-sm text-[var(--muted)]">
          有 {pending.length} 笔待处理订单。
        </p>
      )}

      <h2 className="mt-12 text-lg font-semibold">资金流水</h2>
      {ledger.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--muted)]">暂无流水。</p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-[var(--border)]">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-[var(--card)] text-left text-xs tracking-wide text-[var(--muted)]">
              <tr>
                <th className="px-4 py-3 font-medium">时间（北京时间）</th>
                <th className="px-4 py-3 font-medium">类型</th>
                <th className="px-4 py-3 font-medium">详情</th>
                <th className="px-4 py-3 text-right font-medium">金额</th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((row) => (
                <tr key={row.id} className="border-t border-[var(--border)]">
                  <td className="px-4 py-3 text-[var(--muted)]">{fmtDate(row.createdAt)}</td>
                  <td className="px-4 py-3">{LABEL[row.type] ?? row.type}</td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--muted)]">{row.note ?? '—'}</td>
                  <td
                    className={`px-4 py-3 text-right font-mono tabular-nums ${
                      row.deltaMicroCny >= 0 ? 'text-[var(--accent)]' : ''
                    }`}
                  >
                    {money(row.deltaMicroCny)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-[var(--muted)]">
        余额由账本流水汇总。金额单位为人民币元。
      </p>
    </>
  )
}
