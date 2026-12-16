import { site } from '@/lib/site'
import { PageHeader, SectionTitle, card, panel, tableWrap, table, thead, th, td, note } from '@/components/dashboard/ui'
import { getCurrentUser } from '@/lib/auth'
import { listUsage, usageByModel, usageTotals } from '@/lib/db/queries/usage'
import { StatTile, Meter, DailyColumns, ModelBars } from '@/components/dashboard/charts'

export const metadata = { title: `用量 — ${site.name}` }

const DAYS = 30
import { formatCny } from '@/lib/money'
const money = formatCny
const compact = (n: number) =>
  n >= 1_000_000 ? `${(n / 1e6).toFixed(1)}M` : n >= 1_000 ? `${(n / 1e3).toFixed(1)}K` : String(n)

/** 把有数据的天填进完整的 30 天序列,缺的天补 0 —— 否则柱状图会把时间轴压缩,读起来失真 */
function fillDays(rows: { day: string; revenueMicroCny: number }[], days: number) {
  const byDay = new Map(rows.map((r) => [r.day, r.revenueMicroCny]))
  const out: { day: string; value: number }[] = []
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10)
    out.push({ day: d, value: byDay.get(d) ?? 0 })
  }
  return out
}

export default async function Usage() {
  const user = await getCurrentUser()
  if (!user) return null

  const [daily, byModel, totals] = await Promise.all([
    listUsage(user.id, DAYS),
    usageByModel(user.id, DAYS),
    usageTotals(user.id, DAYS),
  ])

  // 缓存命中率 = 命中的输入 token / 全部输入 token
  const promptTotal = totals.input + totals.cacheRead + totals.cacheWrite
  const cacheHitPct = promptTotal > 0 ? (totals.cacheRead / promptTotal) * 100 : 0

  const dayRows = daily.map((d) => ({ day: d.day, revenueMicroCny: d.revenueMicroCny }))
  const modelRows = byModel.map((m) => ({ model: m.model, value: Number(m.revenue) }))
  const hasData = totals.requests > 0

  return (
    <>
      <PageHeader title="用量" desc={`最近 ${DAYS} 天（UTC 统计日）。`} />

      {!hasData ? (
        <p className={`mt-10 ${panel} text-base text-[var(--muted)]`}>
          暂无用量记录。真实 API 尚未开放。
        </p>
      ) : (
        <>
          <div className="mt-8 grid gap-5 sm:grid-cols-3">
            <StatTile label="消费" value={money(totals.revenue)} hint={`${totals.requests} 次请求`} />
            <StatTile
              label="Token 数量"
              value={compact(promptTotal + totals.output)}
              hint={`${compact(promptTotal)} 输入 · ${compact(totals.output)} 输出`}
            />
            <Meter
              label="缓存命中率"
              pct={cacheHitPct}
              hint="缓存读写费率按各模型独立价格计算。"
            />
          </div>

          <SectionTitle className="mt-14">每日消费</SectionTitle>
          <div className={`mt-5 ${card}`}>
            <DailyColumns rows={fillDays(dayRows, DAYS)} />
          </div>

          <SectionTitle className="mt-14">按模型消费</SectionTitle>
          <div className={`mt-5 ${card}`}>
            <ModelBars rows={modelRows} />
          </div>

          {/* 表格孪生体:图上读不到的精确值都在这儿,数值永远不只靠悬停 */}
          <SectionTitle className="mt-14">消费明细</SectionTitle>
          <div className={`mt-5 ${tableWrap}`}>
            <table className={`${table} min-w-[720px]`}>
              <thead className={thead}>
                <tr>
                  <th className={th}>日期</th>
                  <th className={th}>模型</th>
                  <th className={`${th} text-right`}>请求次数</th>
                  <th className={`${th} text-right`}>输入</th>
                  <th className={`${th} text-right`}>缓存读取</th><th className={`${th} text-right`}>缓存写入</th>
                  <th className={`${th} text-right`}>输出</th>
                  <th className={`${th} text-right`}>消费</th>
                </tr>
              </thead>
              <tbody>
                {daily.map((d) => (
                  <tr key={d.id} className="border-t border-[var(--border)]">
                    <td className={`${td} font-mono text-sm tabular-nums text-[var(--muted)]`}>{d.day}</td>
                    <td className={`${td} font-mono text-sm`}>{d.model}</td>
                    <td className={`${td} text-right font-mono tabular-nums`}>{d.requests}</td>
                    <td className={`${td} text-right font-mono tabular-nums text-[var(--muted)]`}>
                      {compact(d.inputTokens)}
                    </td>
                    <td className={`${td} text-right font-mono tabular-nums text-[var(--accent)]`}>
                      {compact(d.cacheReadTokens)}
                    </td><td className={`${td} text-right font-mono tabular-nums`}>{compact(d.cacheWriteTokens)}</td>
                    <td className={`${td} text-right font-mono tabular-nums text-[var(--muted)]`}>
                      {compact(d.outputTokens)}
                    </td>
                    <td className={`${td} text-right font-mono tabular-nums`}>{money(d.revenueMicroCny)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={note}>
            账单记录 Token 数量与人民币消费。
          </p>
        </>
      )}
    </>
  )
}
