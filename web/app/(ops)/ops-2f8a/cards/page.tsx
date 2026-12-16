import { hasOpsAccess } from '@/lib/auth/ops'
import { batchSummaries } from '@/lib/billing/redeem'
import { CardBatches } from '@/components/ops/card-batches'
export const dynamic = 'force-dynamic'
const fmt = (d: Date) => d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
export default async function Cards() {
  if (!(await hasOpsAccess())) return null
  const rows = await batchSummaries()
  return <main className="mx-auto max-w-5xl p-6 space-y-5">
    <h1 className="text-2xl font-semibold">卡密充值</h1>
    <p className="text-sm text-muted">生成后明文只显示一次（库里只存哈希），请立即下载。用户在「账单」页输入卡密即时到账。可作废整批未使用的卡密。</p>
    <CardBatches batches={rows.map(r => ({ id: r.id, amount: (r.amount / 1_000_000).toFixed(2), count: r.count, redeemed: r.redeemed, voided: r.voided, note: r.note, createdAt: fmt(r.createdAt), expiresAt: r.expiresAt ? fmt(r.expiresAt) : null }))} />
  </main>
}
