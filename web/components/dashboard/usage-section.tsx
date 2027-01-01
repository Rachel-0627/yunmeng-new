import { SectionTitle, card, panel, tableWrap, table, thead, th, td, note } from './ui'
import { listUsage, usageByModel, usageTotals } from '@/lib/db/queries/usage'
import { siteCacheHit } from '@/lib/db/queries/site-stats'
import { StatTile, Meter, DailyColumns, ModelBars } from './charts'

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

/** 概览页里的用量区块(原「用量」页并入概览)。id=usage 供旧链接 /dashboard/usage 跳转定位 */
export async function UsageSection({ userId }: { userId: string }) {

  const [daily, byModel, totals, siteHit] = await Promise.all([
    listUsage(userId, DAYS),
    usageByModel(userId, DAYS),
    usageTotals(userId, DAYS),
    siteCacheHit(),
  ])

  // 缓存命中率 = 命中的输入 token / 全部输入 token
  const promptTotal = totals.input + totals.cacheRead + totals.cacheWrite
  const cacheHitPct = promptTotal > 0 ? (totals.cacheRead / promptTotal) * 100 : 0

  const dayRows = daily.map((d) => ({ day: d.day, revenueMicroCny: d.revenueMicroCny }))
  const modelRows = byModel.map((m) => ({ model: m.model, value: Number(m.revenue) }))
  const hasData = totals.requests > 0
  const siteMeter = siteHit !== null && <Meter label="全站缓存命中率" pct={siteHit} hint="所有用户合计，约每 10 分钟更新。" />

  return (
    <section id="usage" className="mt-12 scroll-mt-24">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-semibold tracking-tight">用量</h2>
        <span className="text-sm text-[var(--muted)]">最近 {DAYS} 天（UTC 统计日）</span>
      </div>

      {!hasData ? (
        <>
          <p className={`mt-5 ${panel} text-[15px] text-[var(--muted)]`}>
            暂无用量记录。
          </p>
          {siteMeter && <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{siteMeter}</div>}
        </>
      ) : (
        <>
          <div className={`mt-5 grid gap-4 ${siteMeter ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'}`}>
            <StatTile label="消费" value={money(totals.revenue)} hint={`${totals.requests} 次请求`} />
            <StatTile
              label="Token 数量"
              value={compact(promptTotal + totals.output)}
              hint={`${compact(promptTotal)} 输入 · ${compact(totals.output)} 输出`}
            />
            <Meter
              label="我的缓存命中率"
              pct={cacheHitPct}
              hint="缓存读写费率按各模型独立价格计算。"
            />
            {siteMeter}
          </div>

          <SectionTitle className="mt-10">每日消费</SectionTitle>
          <div className={`mt-5 ${card}`}>
            <DailyColumns rows={fillDays(dayRows, DAYS)} />
          </div>

          <SectionTitle className="mt-10">按模型消费</SectionTitle>
          <div className={`mt-5 ${card}`}>
            <ModelBars rows={modelRows} />
          </div>

          {/* 表格孪生体:图上读不到的精确值都在这儿,数值永远不只靠悬停 */}
          <SectionTitle className="mt-10">消费明细</SectionTitle>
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
    </section>
  )
}
