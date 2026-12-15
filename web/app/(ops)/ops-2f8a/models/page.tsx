import { getAllModelRows } from '@/lib/pricing/registry'
import { readCnyPrices } from '@/lib/pricing/cny-store'
import { CnyPriceForm } from '@/components/ops/cny-price-form'
export const dynamic = 'force-dynamic'
export default async function OpsModels() {
  const rows = await getAllModelRows()
  return <main className="mx-auto max-w-5xl space-y-5 p-6"><h1 className="text-xl font-semibold">模型人民币价格（草稿）</h1><p>单位：元 / 百万 Token。缓存留空表示不支持，0 表示免费。所有模型暂不上架，Excel 导入将在 1C 提供。</p>
    {rows.length === 0 && <p>暂无模型，请在 1C 导入清单。</p>}
    {rows.map(r => <section key={r.id} className="rounded border p-4"><h2 className="font-medium">{r.modelId} · v{r.priceVersion} · 未开放</h2><p className="text-xs">分组：{r.productGroup}</p><CnyPriceForm key={r.priceVersion} id={r.id} version={r.priceVersion} prices={readCnyPrices(r)} maxPromptTokens={r.maxPricedPromptTokens}/></section>)}
  </main>
}
