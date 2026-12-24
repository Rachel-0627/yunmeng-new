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
 * balanceMicroCny 是总余额，heldMicroCny 是冻结金额；按可用余额（两者之差）判断，与调用检查同一口径。
 * 可用余额低于阈值（或按近 7 天消费不够用 5 天）时提醒。可用余额只要大于 0 就能继续调用，按实际用量扣费，可能小幅透支。
 * spend7dMicroCny 不传时只按阈值判断（账单页）。
 */
export function LowBalance({ balanceMicroCny, heldMicroCny = 0, spend7dMicroCny = 0 }: { balanceMicroCny: number; heldMicroCny?: number; spend7dMicroCny?: number }) {
  const available = balanceMicroCny - heldMicroCny
  const low = available < lowBalanceThresholdMicroCny()
  const fastBurn = spend7dMicroCny > 0 && available / (spend7dMicroCny / 7) <= 5
  if (!low && !fastBurn) return null
  if (!publicGatewayEnabled()) return <div role="status" className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-5 py-3.5 text-[15px] leading-7">当前余额 {formatCny(available)}。API 暂未开放。 <Link href="/dashboard/billing" className="underline">查看账单</Link></div>
  const shop = cardShopUrl()
  const empty = available <= 0
  const frozen = empty && balanceMicroCny > 0
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-500/[0.07] px-5 py-3.5 text-[15px] leading-7">
      <span className="flex-1 min-w-[220px]">
        <strong>{frozen ? '余额被冻结，暂时不能调用' : empty ? '余额已用完' : low ? '可用余额低于 ' + formatCny(lowBalanceThresholdMicroCny()) : '可用余额可能不够用 5 天'}</strong>：可用余额 {formatCny(available)}。
        {frozen ? `总余额 ${formatCny(balanceMicroCny)}，其中 ${formatCny(heldMicroCny)} 因请求进行中或待核对被冻结；如长时间未恢复，请联系客服处理。` : empty ? '充值后才能继续调用。' : '仍可继续使用，按实际用量扣费；余额用完后请求会被拒绝，建议尽快充值。'}
      </span>
      <Link href="/dashboard/billing" className="rounded-lg bg-[var(--accent)] px-4 py-2 text-[15px] font-medium text-white">去充值</Link>
      {shop && <a href={shop} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-4 py-2 text-[15px] font-medium hover:border-[var(--accent)]">去购买卡密 ↗</a>}
    </div>
  )
}
