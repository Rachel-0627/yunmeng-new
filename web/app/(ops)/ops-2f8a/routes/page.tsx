import { hasOpsAccess } from '@/lib/auth/ops'
import { db } from '@/lib/db'
import { models,productGroupSettings,modelRoutes,modelPublishChecks } from '@/lib/db/schema'
import { and,eq,gt,inArray,or } from 'drizzle-orm'
import { RouteForm } from '@/components/ops/route-form'
export const dynamic='force-dynamic'
export default async function Routes(){
 if(!(await hasOpsAccess()))return null
 const [m,g,d,c]=await Promise.all([
  db.select({id:models.id,name:models.modelId,version:models.priceVersion}).from(models).where(and(inArray(models.status,['disabled','active']),gt(models.priceVersion,0))).orderBy(models.modelId),
  db.select({id:productGroupSettings.groupId,protocol:productGroupSettings.protocol}).from(productGroupSettings).where(inArray(productGroupSettings.status,['pending','live'])).orderBy(productGroupSettings.groupId),
  db.select({id:modelRoutes.id,modelRowId:modelRoutes.modelRowId,productGroup:modelRoutes.productGroup,revision:modelRoutes.revision,priceVersion:modelRoutes.priceVersion,config:modelRoutes.config,status:modelRoutes.status,checkId:modelRoutes.checkId}).from(modelRoutes),
  db.select({id:modelPublishChecks.id,modelRowId:modelPublishChecks.modelRowId,productGroup:modelPublishChecks.productGroup,version:modelPublishChecks.priceVersion,source:modelPublishChecks.source}).from(modelPublishChecks).where(and(gt(modelPublishChecks.expiresAt,new Date()),or(and(eq(modelPublishChecks.status,'mock_approved'),eq(modelPublishChecks.source,'mock')),and(eq(modelPublishChecks.status,'checked'),eq(modelPublishChecks.source,'live')))))
 ])
 return <main className="mx-auto max-w-5xl p-6 space-y-5"><h1 className="text-2xl font-semibold">模型路由绑定</h1><p className="text-sm text-muted">每个模型与产品分组一条绑定。模拟路由用于内部测试；真实路由需真实探测并审批后上线。禁止默认渠道与密钥兜底。接 OpenAI 可直接用「快速连接 ChatGPT」。</p><RouteForm models={m} groups={g.filter(x=>x.id!=='unassigned')} drafts={d} checks={c}/></main>
}
