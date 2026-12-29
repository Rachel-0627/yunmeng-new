import { hasOpsAccess } from '@/lib/auth/ops'
import { db } from '@/lib/db'
import { models,productGroupSettings,modelRoutes,modelPublishChecks } from '@/lib/db/schema'
import { and,eq,gt,inArray,or } from 'drizzle-orm'
import { listLines } from '@/lib/db/queries/ops-lines'
import { RouteForm } from '@/components/ops/route-form'
import { PageHead,page } from '@/components/ops/ui'
export const metadata={title:'路由绑定'}
export const dynamic='force-dynamic'
export default async function Routes({searchParams}:{searchParams:Promise<{group?:string}>}){
 if(!(await hasOpsAccess()))return null
 const [{group},m,g,d,c,lines,unpriced]=await Promise.all([
  searchParams,
  db.select({id:models.id,name:models.modelId,version:models.priceVersion,live:eq(models.status,'active').mapWith(Boolean)}).from(models).where(and(inArray(models.status,['disabled','active']),gt(models.priceVersion,0))).orderBy(models.modelId),
  db.select({id:productGroupSettings.groupId,protocol:productGroupSettings.protocol}).from(productGroupSettings).where(inArray(productGroupSettings.status,['pending','live'])).orderBy(productGroupSettings.groupId),
  db.select({id:modelRoutes.id,modelRowId:modelRoutes.modelRowId,productGroup:modelRoutes.productGroup,revision:modelRoutes.revision,priceVersion:modelRoutes.priceVersion,config:modelRoutes.config,status:modelRoutes.status,checkId:modelRoutes.checkId}).from(modelRoutes),
  db.select({id:modelPublishChecks.id,modelRowId:modelPublishChecks.modelRowId,productGroup:modelPublishChecks.productGroup,version:modelPublishChecks.priceVersion,source:modelPublishChecks.source}).from(modelPublishChecks).where(and(gt(modelPublishChecks.expiresAt,new Date()),or(and(eq(modelPublishChecks.status,'mock_approved'),eq(modelPublishChecks.source,'mock')),and(eq(modelPublishChecks.status,'checked'),eq(modelPublishChecks.source,'live'))))),
  listLines(),
  db.$count(models,eq(models.priceVersion,0))
 ])
 return <main className={page+' space-y-6'}><PageHead title="路由绑定">决定每个分组的模型走哪家上游。一个模型可以绑多个分组，每条都要单独填上游和成本，真实探测并审批后上线。图片、视频、音频模型不用绑，在「按张/按秒」页配置。{unpriced>0&&` 另有 ${unpriced} 个模型还没有价格，导入价格后才会出现在这里。`}</PageHead><RouteForm models={m} groups={g.filter(x=>x.id!=='unassigned')} drafts={d} checks={c} lines={lines} group={g.some(x=>x.id===group)?group:undefined}/></main>
}
