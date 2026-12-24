import { site } from '@/lib/site'
import { PageHeader, SectionTitle, card, panel, statLabel, statValue, tableWrap, table, thead, th, td, note } from '@/components/dashboard/ui'
import { getCurrentUser } from '@/lib/auth'
import { availableMicroCny } from '@/lib/gateway/key-info'
import { listLedger, listOrders } from '@/lib/db/queries/ledger'
import { Topup } from '@/components/dashboard/topup'
import { cardShopUrl } from '@/lib/card-shop'
import { LowBalance } from '@/components/dashboard/low-balance'
import { RequestNotice } from '@/components/dashboard/request-notice'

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
  const [funds, ledger, orders] = await Promise.all([
    availableMicroCny(user.id),
    listLedger(user.id, 100),
    listOrders(user.id, 50),
  ])
  const pending = orders.filter((o) => o.status === 'pending')

  return (
    <>
      <PageHeader title="账单" />
      <div className="mt-8"><LowBalance balanceMicroCny={funds.balance} heldMicroCny={funds.held} /><RequestNotice userId={user.id} /></div>

      <div className={`mt-8 ${card}`}>
        <div className={statLabel}>可用余额</div>
        <div className={`${statValue} sm:text-5xl`}>{money(funds.available)}</div>
        {funds.held > 0 && <p className="mt-2 text-[15px] text-[var(--muted)]">总余额 {money(funds.balance)}，其中 {money(funds.held)} 因请求进行中或待核对被冻结，结清后按实际用量扣费，其余解冻。</p>}
      </div>

      <SectionTitle className="mt-12">卡密充值</SectionTitle>
      <div className={`mt-5 ${card}`}>
        <Topup shopUrl={cardShopUrl()} />
      </div>

      {pending.length > 0 && (
        <p className={`mt-6 ${panel} py-4 text-base text-[var(--muted)]`}>
          有 {pending.length} 笔待处理订单。
        </p>
      )}

      <SectionTitle className="mt-14">资金流水</SectionTitle>
      {ledger.length === 0 ? (
        <p className={`mt-5 ${panel} text-base text-[var(--muted)]`}>暂无流水。</p>
      ) : (
        <div className={`mt-5 ${tableWrap}`}>
          <table className={`${table} min-w-[560px]`}>
            <thead className={thead}>
              <tr>
                <th className={th}>时间（北京时间）</th>
                <th className={th}>类型</th>
                <th className={th}>详情</th>
                <th className={`${th} text-right`}>金额</th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((row) => (
                <tr key={row.id} className="border-t border-[var(--border)]">
                  <td className={`${td} text-[var(--muted)]`}>{fmtDate(row.createdAt)}</td>
                  <td className={td}>{LABEL[row.type] ?? row.type}</td>
                  <td className={`${td} font-mono text-sm text-[var(--muted)]`}>{row.note ?? '—'}</td>
                  <td
                    className={`${td} text-right font-mono tabular-nums ${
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
      <p className={note}>
        总余额由账本流水汇总，可用余额为总余额减去冻结金额。金额单位为人民币元。
      </p>
    </>
  )
}
