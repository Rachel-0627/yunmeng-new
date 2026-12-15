import { PublishCheck } from '@/components/ops/publish-check'
import { getLatestCheck } from '@/lib/pricing/publish-store'
import { getAllModelRows, getGroupSettings } from '@/lib/pricing/registry'
import { readCnyPrices } from '@/lib/pricing/cny-store'
import { ExcelImport } from '@/components/ops/excel-import'
import { CnyPriceForm } from '@/components/ops/cny-price-form'
export const dynamic = 'force-dynamic'
export default async function OpsModels() {
  const [rows,groups] = await Promise.all([getAllModelRows(),getGroupSettings()])
  const checks = await Promise.all(rows.map(r=>getLatestCheck(r.id)))
  return <main className="mx-auto max-w-5xl space-y-5 p-6"><h1 className="text-xl font-semibold">模型人民币价格（草稿）</h1><p>单位：元 / 百万 Token。缓存留空表示不支持，0 表示免费。所有模型暂不上架，Excel 可批量保存草稿。</p>
    <ExcelImport />
    {rows.length === 0 && <p>暂无模型，请上传价格清单。</p>}
    {rows.map((r,i) => <section key={r.id} className="rounded border p-4"><h2 className="font-medium">{r.modelId} · v{r.priceVersion} · 未开放</h2><p className="text-xs">分组：{r.productGroup}</p><CnyPriceForm key={r.priceVersion} id={r.id} version={r.priceVersion} prices={readCnyPrices(r)} maxPromptTokens={r.maxPricedPromptTokens}/>{checks[i]&&checks[i]?.priceVersion===r.priceVersion&&<p className="text-xs mt-2">最近模拟检查：{checks[i]?.status}（不代表真实上架）</p>}<PublishCheck id={r.id} version={r.priceVersion} model={r.upstreamId} groups={groups.filter(g=>g.groupId!=='unassigned').map(g=>({id:g.groupId,name:g.displayName||g.groupId}))}/></section>)}
  </main>
}
