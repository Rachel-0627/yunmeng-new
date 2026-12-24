import Link from 'next/link'
import type { OpsAlerts } from '@/lib/gateway/alerts'

/** 后台每页顶部的失败请求提醒；没有需要注意的事时不显示。 */
export function AlertBanner({ alerts }: { alerts: OpsAlerts }) {
  const { manual, autoReleased24h, failing } = alerts
  if (!manual && !autoReleased24h && !failing.length) return null
  const urgent = manual > 0 || failing.length > 0
  return (
    <div role="alert" className={`border-b px-5 py-3 text-[15px] leading-7 ${urgent ? 'border-red-500/40 bg-red-500/[0.06]' : 'border-amber-500/40 bg-amber-500/[0.07]'}`}>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-1">
        <div className="flex-1 min-w-[240px]">
          {manual > 0 && <p><strong>{manual} 条请求要你处理</strong>：用户的钱还冻结着或已扣，不会自动退回。</p>}
          {failing.length > 0 && <p><strong>调用失败偏多</strong>（近 24 小时）：{failing.slice(0, 5).map(f => `${f.model} 失败 ${f.failed}/${f.total}`).join('，')}{failing.length > 5 ? ` 等 ${failing.length} 个模型` : ''}。请检查上游。</p>}
          {autoReleased24h > 0 && <p>近 24 小时自动退回 {autoReleased24h} 条，可对照上游账单。</p>}
        </div>
        <Link href="/ops-2f8a/reviews" className="font-medium text-[var(--accent)] underline underline-offset-4">查看异常对账</Link>
      </div>
    </div>
  )
}
