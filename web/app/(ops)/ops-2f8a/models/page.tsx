import { hasOpsAccess } from '@/lib/auth/ops'
import { getAllModelRows,getGroupSettings } from '@/lib/pricing/registry'
import { readCnyPrices } from '@/lib/pricing/cny-store'
import { ExcelImport } from '@/components/ops/excel-import'
import { PageHead,page } from '@/components/ops/ui'
import { ModelCatalog } from '@/components/ops/model-catalog'
import { categoryOf } from '@/lib/pricing/catalog'
import { db } from '@/lib/db'
import { modelPublishChecks } from '@/lib/db/schema-publish'
import { desc } from 'drizzle-orm'
export const metadata={title:'模型目录'}
export const dynamic='force-dynamic'
export default async function OpsModels(){
  if (!(await hasOpsAccess())) return null

 const [rows,groups,checks]=await Promise.all([getAllModelRows(),getGroupSettings(),db.selectDistinctOn([modelPublishChecks.modelRowId]).from(modelPublishChecks).orderBy(modelPublishChecks.modelRowId,desc(modelPublishChecks.createdAt))])
 const latest=new Map(checks.map(c=>[c.modelRowId,c]))
 const catalog=rows.map(r=>({id:r.id,modelId:r.modelId,displayName:r.displayName,category:categoryOf(r.modelId),version:r.priceVersion,visible:r.priceVersion>0&&r.publicPreviewVersion===r.priceVersion,prices:readCnyPrices(r),live:r.status==='active',upstreamId:r.upstreamId,maxPromptTokens:r.maxPricedPromptTokens,check:latest.get(r.id)?.priceVersion===r.priceVersion?latest.get(r.id)!.status:null}))
 return <main className={page+' space-y-6'}><PageHead title="模型目录">价格单位是元 / 百万 Token。这里导入价格表、改未在售模型的价格；在售模型请到「模型售价」页改价。价格预览公开后，客户能看到价格，但不代表能调用。</PageHead>
 <ExcelImport/>
 <ModelCatalog rows={catalog} groups={groups.filter(g=>g.groupId!=='unassigned').map(g=>({id:g.groupId,name:g.displayName||g.groupId}))}/>
 </main>
}
