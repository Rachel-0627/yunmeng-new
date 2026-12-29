import Link from 'next/link'
import { hasOpsAccess } from '@/lib/auth/ops'
import { PublishCheck } from '@/components/ops/publish-check'
import { getAllModelRows,getGroupSettings } from '@/lib/pricing/registry'
import { readCnyPrices } from '@/lib/pricing/cny-store'
import { ExcelImport } from '@/components/ops/excel-import'
import { CnyPriceForm } from '@/components/ops/cny-price-form'
import { ModelCatalog } from '@/components/ops/model-catalog'
import { categoryOf } from '@/lib/pricing/catalog'
import { db } from '@/lib/db'
import { modelPublishChecks } from '@/lib/db/schema-publish'
import { desc } from 'drizzle-orm'
export const dynamic='force-dynamic'
export default async function OpsModels(){
  if (!(await hasOpsAccess())) return null

 const [rows,groups,checks]=await Promise.all([getAllModelRows(),getGroupSettings(),db.selectDistinctOn([modelPublishChecks.modelRowId]).from(modelPublishChecks).orderBy(modelPublishChecks.modelRowId,desc(modelPublishChecks.createdAt))])
 const latest=new Map(checks.map(c=>[c.modelRowId,c]))
 const catalog=rows.map(r=>({id:r.id,modelId:r.modelId,displayName:r.displayName,category:categoryOf(r.modelId),version:r.priceVersion,visible:r.priceVersion>0&&r.publicPreviewVersion===r.priceVersion,prices:readCnyPrices(r),group:r.productGroup,live:r.status==='active'}))
 return <main className="mx-auto max-w-6xl px-5 py-8 space-y-6"><header><p className="text-sm text-accent">运营后台 / 模型</p><h1 className="mt-2 text-2xl font-semibold">模型与人民币价格</h1><p className="mt-2 text-sm text-muted">元 / 百万 Token。公开预览与真实上架相互独立，这里只能改未在售模型的价格，改后自动隐藏原预览；在售模型请到「会员价格」页改价。</p></header>
 <ExcelImport/><ModelCatalog rows={catalog}/>
 <h2 className="text-xl font-semibold">单模型编辑与渠道预检</h2>
 {rows.map(r=>{const c=latest.get(r.id);return <section key={r.id} id={'model-'+r.id} className="scroll-mt-20 rounded-xl border border-border p-5"><h3 className="font-semibold">{r.modelId} · v{r.priceVersion}</h3><p className="text-xs text-muted">{categoryOf(r.modelId)} · {r.productGroup} · {r.status==='active'?'在售':'未在售'}</p>{r.status==='active'?<p className="mt-4 text-sm">在售模型不能在这里改价，请到 <Link href="/ops-2f8a/tiers" className="underline">会员价格</Link> 页修改，保存后保持在售。</p>:<div className="mt-4"><CnyPriceForm key={r.priceVersion} id={r.id} version={r.priceVersion} prices={readCnyPrices(r)} maxPromptTokens={r.maxPricedPromptTokens}/></div>}{c&&c.priceVersion===r.priceVersion&&<p className="mt-3 text-xs text-muted">最近模拟记录：{c.status==='mock_approved'?'模拟审批通过':'模拟预检记录'}（仅历史证据，不代表真实可售）</p>}{r.status!=='active'&&<PublishCheck key={r.priceVersion} id={r.id} version={r.priceVersion} model={r.upstreamId} groups={groups.filter(g=>g.groupId!=='unassigned').map(g=>({id:g.groupId,name:g.displayName||g.groupId}))}/>}</section>})}
 </main>
}
