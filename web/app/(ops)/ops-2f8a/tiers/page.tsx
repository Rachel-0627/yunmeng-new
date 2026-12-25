import { hasOpsAccess } from '@/lib/auth/ops'
import { formatCny } from '@/lib/money'
import { displayRate } from '@/lib/pricing/catalog'
import { lastMemberImport } from '@/lib/pricing/member-import'
import { feeBps } from '@/lib/pricing/member-prices'
import { listTierRows } from '@/lib/pricing/tier-view'
import { FeeForm, MemberPriceImport, UndoImport } from '@/components/ops/member-prices'
import { Section, fmtTime } from '@/components/ops/ui'
export const metadata = { title: 'ops · 会员价格', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'
const num = 'px-4 py-3 text-right tabular-nums'

export default async function MemberPrices() {
  if (!(await hasOpsAccess())) return null
  const [rows, fee, last] = await Promise.all([listTierRows(), feeBps(), lastMemberImport()])
  const commission = (r: (typeof rows)[number], bps: number | null) => {
    if (bps === null || r.cost === null) return '—'
    const profit = Number(r.standard) * (1 - fee / 10_000) - Number(r.cost)
    return bps / 100 + '%（' + formatCny(Math.max(0, Math.floor(profit * bps * 100))) + '）'
  }
  const unset = rows.filter(r => r.standardBps === null).length
  return <main className="mx-auto max-w-6xl px-5 py-10">
    <h1 className="text-2xl font-semibold">会员价格</h1>
    <p className="mt-2 text-[15px] text-[var(--muted)]">每个规格三种会员的价格，和邀请人能拿的佣金。用价格表一次导入，也可以整体撤回。</p>
    <MemberPriceImport lastId={last?.id} />
    {last && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] px-5 py-4 text-[15px]"><span>最近一次导入：{fmtTime(last.committedAt!)} · {last.fileName}</span><UndoImport batchId={last.id} /></div>}
    <Section title="手续费" desc="算佣金时先从好友付的钱里扣掉，只影响之后产生的佣金。"><FeeForm fee={fee / 100} /></Section>
    <Section title="现在的价格" desc="单位：元。佣金括号里是好友每用一个计费单位、按标准价付费时邀请人拿到的钱。">
      {unset > 0 && <p className="mt-3 text-[15px] text-amber-800 dark:text-amber-300">有 {unset} 个规格还没导入会员价：所有会员都按标准价收，也没有佣金。</p>}
      {rows.length === 0 ? <p className="mt-4 text-[var(--muted)]">还没有在售模型。</p> : <div className="mt-4 overflow-x-auto rounded-xl border border-[var(--border)]"><table className="w-full min-w-[1080px] text-[15px]">
        <thead className="bg-[var(--card)] text-left text-[var(--muted)]"><tr><th className="px-4 py-3 font-medium">模型</th><th className="px-4 py-3 font-medium">计费项</th>{['进货价', '标准会员', '高级会员', '企业合作', '标准会员佣金', '高级会员佣金'].map(h => <th key={h} className="px-4 py-3 text-right font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={r.modelId + r.item} className="border-t border-[var(--border)]"><td className="px-4 py-3 font-medium">{rows[i - 1]?.modelId === r.modelId ? '' : r.modelId}</td><td className="px-4 py-3 text-[var(--muted)]">{r.item}{r.stale && <div className="text-sm text-amber-800 dark:text-amber-300">导入后又改过标准价</div>}</td>
          <td className={num}>{displayRate(r.cost)}</td><td className={num}>{displayRate(r.standard)}</td><td className={num}>{r.standardBps === null ? '—' : displayRate(r.agent)}</td><td className={num}>{r.standardBps === null ? '—' : <>{displayRate(r.channel)}{r.noChannel && <div className="text-sm text-[var(--muted)]">同高级价</div>}</>}</td><td className={num}>{commission(r, r.standardBps)}</td><td className={num}>{commission(r, r.agentBps)}</td></tr>)}</tbody></table></div>}
    </Section>
  </main>
}
