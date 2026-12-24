import { hasOpsAccess } from '@/lib/auth/ops'
import { displayRate } from '@/lib/pricing/catalog'
import { listTierRows } from '@/lib/pricing/tier-view'
export const metadata = { title: 'ops · tiers', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'
const num = 'px-4 py-3 text-right font-mono tabular-nums'
/** 三档价格对照：只读。改标准售价或进货价去「人民币定价」「按张/按秒」。 */
export default async function Tiers() {
  if (!(await hasOpsAccess())) return null
  const rows = await listTierRows()
  const margin = (price: string, cost: string | null) => cost === null || Number(price) === 0 ? '—' : ((1 - Number(cost) / Number(price)) * 100).toFixed(1) + '%'
  return <main className="mx-auto max-w-6xl px-5 py-10">
    <h1 className="text-xl font-semibold">三档价格</h1>
    <p className="mt-2 max-w-3xl text-sm leading-6 text-muted">代理价是标准售价的 80%，最低为进货价 × 1.2；渠道价是标准售价的 70%，最低为进货价 × 1.1。改了标准售价或进货价，这里自动跟着变。单位：元。</p>
    {rows.length === 0 ? <p className="mt-6 text-muted">还没有在售模型。</p> : <div className="mt-6 overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[900px] text-sm">
      <thead className="bg-card text-left text-muted"><tr><th className="px-4 py-3 font-medium">模型</th><th className="px-4 py-3 font-medium">计费项</th>{['进货价', '标准售价', '代理价', '渠道价', '渠道价毛利', '好友消费给邀请人'].map(h => <th key={h} className="px-4 py-3 text-right font-medium">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={r.modelId + r.item} className="border-t border-border"><td className="px-4 py-3 font-medium">{rows[i - 1]?.modelId === r.modelId ? '' : r.modelId}</td><td className="px-4 py-3 text-muted">{r.item}</td>
        <td className={num}>{displayRate(r.cost)}</td><td className={num}>{displayRate(r.standard)}</td><td className={num}>{displayRate(r.agent)}</td><td className={num}>{displayRate(r.channel)}</td><td className={num}>{margin(r.channel, r.cost)}</td><td className={num}>{displayRate((Number(r.standard) - Number(r.agent)).toFixed(6))}</td></tr>)}</tbody></table></div>}
  </main>
}
