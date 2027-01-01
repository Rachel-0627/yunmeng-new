import { hasOpsAccess } from '@/lib/auth/ops'
import { lastPriceChange } from '@/lib/pricing/price-import'
import { listPriceRows } from '@/lib/pricing/price-list'
import { PriceImport, UndoImport } from '@/components/ops/price-import'
import { PriceEditor } from '@/components/ops/price-editor'
import { PageHead, Section, fmtTime, page } from '@/components/ops/ui'
export const metadata = { title: '模型售价' }
export const dynamic = 'force-dynamic'

export default async function Prices() {
  if (!(await hasOpsAccess())) return null
  const [rows, last] = await Promise.all([listPriceRows(), lastPriceChange()])
  return <main className={page}>
    <PageHead title="模型售价">每个规格只有一个售价，所有用户同价。可以在表格里直接改，也可以用价格表一次导入；最近一次改动能撤回。</PageHead>
    {last && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] px-5 py-4 text-[15px]"><span>最近一次改动：{fmtTime(last.committedAt!)} · {last.fileName}</span><UndoImport batchId={last.id} /></div>}
    <Section title="所有模型的价格" desc="单位：元。直接在格子里改售价，改完点下面的「保存」。">
      {rows.length === 0 ? <p className="mt-4 text-[var(--muted)]">还没有模型。</p> : <PriceEditor rows={rows} />}
    </Section>
    <PriceImport lastId={last?.id} />
  </main>
}
