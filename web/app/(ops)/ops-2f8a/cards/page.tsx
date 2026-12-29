import { hasOpsAccess } from '@/lib/auth/ops'
import { batchSummaries, cardTotals } from '@/lib/billing/redeem'
import { formatCny } from '@/lib/money'
import { CardBatches } from '@/components/ops/card-batches'
import { PageHead, fmtTime, page, small } from '@/components/ops/ui'
export const metadata = { title: '卡密' }
export const dynamic = 'force-dynamic'
export default async function Cards() {
  if (!(await hasOpsAccess())) return null
  const [rows, t] = await Promise.all([batchSummaries(), cardTotals()])
  return <main className={page + ' space-y-6'}>
    <PageHead title="卡密">客户在「账单」页输入卡密，马上到账。卡密原文只在生成时显示一次，系统不保存，请马上下载。</PageHead>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{([['还能兑换', t.unused], ['已兑换', t.redeemed], ['已过期', t.expired], ['已作废', t.void]] as const).map(([label, x]) => <div key={label} className="rounded-xl border border-[var(--border)] px-5 py-4"><div className="text-[15px] text-[var(--muted)]">{label}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{formatCny(x.micro)}</div><div className={small}>{x.count} 张</div></div>)}</div>
    <CardBatches batches={rows.map(r => ({ id: r.id, amount: (r.amount / 1_000_000).toFixed(2), count: r.count, redeemed: r.redeemed, voided: r.voided, expired: r.expired, note: r.note, createdAt: fmtTime(r.createdAt), expiresAt: r.expiresAt ? fmtTime(r.expiresAt) : null }))} />
  </main>
}
