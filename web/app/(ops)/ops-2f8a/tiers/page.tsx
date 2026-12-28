import { hasOpsAccess } from '@/lib/auth/ops'
import { lastMemberImport } from '@/lib/pricing/member-import'
import { commissionRules } from '@/lib/partner/commission-rate'
import { feeBps } from '@/lib/pricing/member-prices'
import { listTierRows } from '@/lib/pricing/tier-view'
import { FeeForm, MemberPriceImport, UndoImport } from '@/components/ops/member-prices'
import { PriceEditor } from '@/components/ops/price-editor'
import { Section, fmtTime } from '@/components/ops/ui'
export const metadata = { title: 'ops · 会员价格', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

export default async function MemberPrices() {
  if (!(await hasOpsAccess())) return null
  const [rows, fee, last] = await Promise.all([listTierRows(), feeBps(), lastMemberImport()])
  const rules = commissionRules()
  const unset = rows.filter(r => r.live && !r.member).length
  return <main className="mx-auto max-w-6xl px-5 py-10">
    <h1 className="text-2xl font-semibold">会员价格</h1>
    <p className="mt-2 text-[15px] text-[var(--muted)]">每个规格三种会员的价格，和邀请人能拿的佣金。可以在下面的表格里直接改，也可以用价格表一次导入；最近一次改动能撤回。</p>
    {last && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] px-5 py-4 text-[15px]"><span>最近一次改动：{fmtTime(last.committedAt!)} · {last.fileName}</span><UndoImport batchId={last.id} /></div>}
    <Section title="所有模型的价格" desc="单位：元。三种会员的价格都能直接在格子里改，改完点下面的「保存」；佣金比例按新价格自动重算。高级价留空就同标准价，企业价留空就同高级价。佣金括号里是好友每用一个计费单位、按标准价付费时邀请人拿到的钱。">
      {unset > 0 && <p className="mt-3 text-[15px] text-amber-800 dark:text-amber-300">有 {unset} 个在售规格还没设置会员价：所有会员都按标准价收，也没有佣金。</p>}
      {!rules && <p className="mt-3 text-[15px] text-amber-800 dark:text-amber-300">服务器还没配置佣金规则，暂时只能用价格表改价。</p>}
      {rows.length === 0 ? <p className="mt-4 text-[var(--muted)]">还没有模型。</p> : <PriceEditor rows={rows} fee={fee} rules={rules} />}
    </Section>
    <MemberPriceImport lastId={last?.id} />
    <Section title="手续费" desc="算佣金时先从好友付的钱里扣掉，只影响之后产生的佣金。"><FeeForm fee={fee / 100} /></Section>
  </main>
}
