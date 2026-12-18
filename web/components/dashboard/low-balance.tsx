import Link from 'next/link'
import { formatCny } from '@/lib/money'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'
import { cardShopUrl } from '@/lib/card-shop'

/** 低余额提醒阈值（元）：环境变量 YUNMENG_LOW_BALANCE_CNY，默认 4。 */
export function lowBalanceThresholdMicroCny(): number {
  const v = Number(process.env.YUNMENG_LOW_BALANCE_CNY)
  return Math.round((Number.isFinite(v) && v >= 0 && v <= 100000 ? v : 4) * 1_000_000)
}

/**
 * 余额低于阈值（或按近 7 天消费不够用 5 天）时提醒。余额只要大于 0 就能继续调用，按实际用量扣费，可能小幅透支。
 * spend7dMicroCny 不传时只按阈值判断（账单页）。
 */
export function LowBalance({ balanceMicroCny, spend7dMicroCny = 0 }: { balanceMicroCny: number; spend7dMicroCny?: number }) {
  const low = balanceMicroCny < lowBalanceThresholdMicroCny()
  const fastBurn = spend7dMicroCny > 0 && balanceMicroCny / (spend7dMicroCny / 7) <= 5
  if (!low && !fastBurn) return null
  if (!publicGatewayEnabled()) return <div role="status" className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-5 py-3.5 text-[15px] leading-7">当前余额 {formatCny(balanceMicroCny)}。API 暂未开放。 <Link href="/dashboard/billing" className="underline">查看账单</Link></div>
  const shop = cardShopUrl()
  const empty = balanceMicroCny <= 0
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-500/[0.07] px-5 py-3.5 text-[15px] leading-7">
      <span className="flex-1 min-w-[220px]">
        <strong>{empty ? '余额已用完' : '余额低于 ' + formatCny(lowBalanceThresholdMicroCny())}</strong>：当前余额 {formatCny(balanceMicroCny)}。
        {empty ? '充值后才能继续调用。' : '仍可继续使用，按实际用量扣费；余额用完后请求会被拒绝，建议尽快充值。'}
      </span>
      <Link href="/dashboard/billing" className="rounded-lg bg-[var(--accent)] px-4 py-2 text-[15px] font-medium text-white">去充值</Link>
      {shop && <a href={shop} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-4 py-2 text-[15px] font-medium hover:border-[var(--accent)]">去购买卡密 ↗</a>}
    </div>
  )
}
