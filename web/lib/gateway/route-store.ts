import { and,eq } from 'drizzle-orm'
import { db } from '../db'
import { models,productGroupSettings,modelRoutes,modelRouteHistory,modelPublishChecks,apiKeys,users } from '../db/schema'
import { normalizePrices,checkCnyMargin } from '../pricing/cny'
import { readCnyPrices } from '../pricing/cny-store'
import { evaluatePublish,evaluateLivePublish } from '../pricing/publish-guard'
import { readDevChannels } from '../newapi/model-availability'
import { validateRoute,productionMode,type RouteConfig,type RouteSnapshot,type RouteProtocol } from './route-types'
const priceEqual=(a:RouteConfig['costs'],b:RouteConfig['costs'])=>{
 const x=normalizePrices(a),y=normalizePrices(b)
 return (['input','output','cacheRead','cacheWrite'] as const).every(k=>x[k]===y[k])
}
type RouteRow=typeof modelRoutes.$inferSelect
type ModelRow=typeof models.$inferSelect
type GroupRow=typeof productGroupSettings.$inferSelect
type CheckRow=typeof modelPublishChecks.$inferSelect
/** 纯验证函数；预算事务内再次调用，禁止使用过期或错误绑定。 */
export function assertMockBinding(binding:RouteRow,model:ModelRow,group:GroupRow,check:CheckRow):RouteSnapshot{
 const c=validateRoute(binding.config)
 if(binding.status!=='mock_ready'||c.mode!=='mock'||binding.checkId!==check.id||check.source!=='mock'||check.status!=='mock_approved'||check.expiresAt.getTime()<=Date.now())throw new Error('路由或模拟审批未就绪/已过期')
 if(binding.modelRowId!==model.id||binding.productGroup!==group.groupId||check.modelRowId!==model.id||check.productGroup!==group.groupId||group.groupId==='unassigned'||group.protocol!==c.protocol||group.status!=='pending')throw new Error('产品分组或协议不匹配')
 if(model.status!=='disabled'||model.priceVersion!==binding.priceVersion||model.priceVersion!==check.priceVersion||model.maxPricedPromptTokens!==check.maxPromptTokens||model.contextWindow!==check.contextWindow)throw new Error('模型价格或状态已变化')
 const p=readCnyPrices(model)
 if(!p||!priceEqual(p,check.prices)||!priceEqual(c.costs,check.costs)||c.upstreamModel!==check.upstreamModel||c.upstreamGroup!==check.upstreamGroup||c.channelId!==check.channelId)throw new Error('路由与价格或成本审批证据不一致')
 return {...c,bindingId:binding.id,revision:binding.revision,modelId:model.modelId,productGroup:group.groupId,priceVersion:model.priceVersion,checkId:check.id,maxPromptTokens:check.maxPromptTokens}
}
type Tx=Parameters<Parameters<typeof db.transaction>[0]>[0]
/** 成本够不够毛利底线、缓存项和售价对不对得上。 */
export function assertRouteCosts(prices:RouteConfig['costs'],costs:RouteConfig['costs']){
 const issue=checkCnyMargin(prices,[costs]);if(issue)throw new Error(issue)
 for(const k of ['cacheRead','cacheWrite'] as const)if((prices[k]===null)!==(costs[k]===null))throw new Error('缓存能力与成本不匹配')
}
/** 保存为草稿；传入 outer 时并入外层事务。 */
export async function saveRoute(input:{modelRowId:string;productGroup:string;expectedRevision:number;expectedPriceVersion:number;config:RouteConfig;actorId:string},outer?:Tx){
 if(!input.actorId||!Number.isInteger(input.expectedRevision)||input.expectedRevision<0||input.expectedRevision>=2147483647)throw new Error('路由版本无效')
 const config=validateRoute({...input.config,costs:normalizePrices(input.config.costs)})
 const run=async(tx:Tx)=>{
  const [model]=await tx.select().from(models).where(eq(models.id,input.modelRowId)).for('update')
  if(!model||!['disabled','active'].includes(model.status)||model.priceVersion!==input.expectedPriceVersion)throw new Error('模型或价格版本已变化')
  const [group]=await tx.select().from(productGroupSettings).where(eq(productGroupSettings.groupId,input.productGroup))
  if(!group||group.groupId==='unassigned'||group.protocol!==config.protocol||!['pending','live'].includes(group.status))throw new Error('请配置匹配协议的产品分组')
 if(config.mode==='mock'&&group.status!=='pending')throw new Error('模拟路由只能绑定待验证分组')
  const prices=readCnyPrices(model)
  if(!prices)throw new Error('请先配置人民币售价')
  assertRouteCosts(prices,config.costs)
  const [current]=await tx.select().from(modelRoutes).where(and(eq(modelRoutes.modelRowId,model.id),eq(modelRoutes.productGroup,group.groupId))).for('update')
  if((current?.revision??0)!==input.expectedRevision)throw new Error('路由版本已变化，请刷新')
  const values={revision:input.expectedRevision+1,priceVersion:model.priceVersion,config,checkId:null,status:'draft',actorId:input.actorId,updatedAt:new Date()}
  const [binding]=current?await tx.update(modelRoutes).set(values).where(eq(modelRoutes.id,current.id)).returning():await tx.insert(modelRoutes).values({...values,modelRowId:model.id,productGroup:group.groupId}).returning()
  await tx.insert(modelRouteHistory).values({bindingId:binding.id,...values})
  return binding
 }
 return outer?run(outer):db.transaction(run)
}
/** 只能激活模拟绑定；真实草稿无论是否有模拟审批都不得启用。 */
export async function approveMockRoute(input:{id:string;revision:number;checkId:string;actorId:string}){
 if(!input.actorId)throw new Error('未授权')
 const channels=await readDevChannels()
 return db.transaction(async tx=>{
  const [initial]=await tx.select().from(modelRoutes).where(eq(modelRoutes.id,input.id))
  if(!initial)throw new Error('路由不存在')
  const [model]=await tx.select().from(models).where(eq(models.id,initial.modelRowId)).for('update')
  const [binding]=await tx.select().from(modelRoutes).where(eq(modelRoutes.id,input.id)).for('update')
  if(!binding||binding.revision!==input.revision||binding.revision>=2147483647||binding.status!=='draft'||binding.config.mode!=='mock')throw new Error('只允许当前模拟草稿审批')
  const [group]=await tx.select().from(productGroupSettings).where(eq(productGroupSettings.groupId,binding.productGroup))
  const [check]=await tx.select().from(modelPublishChecks).where(eq(modelPublishChecks.id,input.checkId))
  if(!model||!group||!check||check.actorId!==input.actorId)throw new Error('审批证据无效或无权使用')
  const snapshot=assertMockBinding({...binding,status:'mock_ready',checkId:check.id},model,group,check)
  evaluatePublish({prices:check.prices,costs:snapshot.costs,version:check.priceVersion,contextWindow:check.contextWindow,maxPromptTokens:check.maxPromptTokens,productGroup:group.groupId,upstreamGroup:snapshot.upstreamGroup,upstreamModel:snapshot.upstreamModel,channelId:snapshot.channelId,channels})
  const values={revision:binding.revision+1,status:'mock_ready',checkId:check.id,actorId:input.actorId,updatedAt:new Date()}
  const [updated]=await tx.update(modelRoutes).set(values).where(eq(modelRoutes.id,binding.id)).returning()
  await tx.insert(modelRouteHistory).values({bindingId:updated.id,revision:updated.revision,priceVersion:updated.priceVersion,config:updated.config,checkId:updated.checkId,status:updated.status,actorId:input.actorId})
  return updated
 })
}
/** 3A 真实路由：已由真实探测审批、模型在售、产品分组已上线；改价或改路由即失效。 */
export function assertLiveBinding(binding:RouteRow,model:ModelRow,group:GroupRow,check:CheckRow):RouteSnapshot{
 const c=validateRoute(binding.config)
 if(binding.status!=='live'||c.mode!=='real'||binding.checkId!==check.id||check.source!=='live'||check.status!=='live_approved')throw new Error('真实路由未审批或已下线')
 if(binding.modelRowId!==model.id||binding.productGroup!==group.groupId||check.modelRowId!==model.id||check.productGroup!==group.groupId||group.groupId==='unassigned'||group.protocol!==c.protocol||group.status!=='live')throw new Error('产品分组或协议不匹配')
 if(model.status!=='active'||model.priceVersion!==binding.priceVersion||model.priceVersion!==check.priceVersion||model.maxPricedPromptTokens!==check.maxPromptTokens||model.contextWindow!==check.contextWindow)throw new Error('模型价格或状态已变化')
 const p=readCnyPrices(model)
 if(!p||!priceEqual(p,check.prices)||!priceEqual(c.costs,check.costs)||c.upstreamModel!==check.upstreamModel||c.upstreamGroup!==check.upstreamGroup||c.channelId!==check.channelId)throw new Error('路由与价格或成本审批证据不一致')
 return {...c,bindingId:binding.id,revision:binding.revision,modelId:model.modelId,productGroup:group.groupId,priceVersion:model.priceVersion,checkId:check.id,maxPromptTokens:check.maxPromptTokens}
}
/** 按路由模式选择校验；生产部署模式下拒绝一切模拟路由。 */
export function assertBinding(binding:RouteRow,model:ModelRow,group:GroupRow,check:CheckRow):RouteSnapshot{
 if(binding.config.mode==='real')return assertLiveBinding(binding,model,group,check)
 if(productionMode())throw new Error('生产环境禁止模拟路由')
 return assertMockBinding(binding,model,group,check)
}
export async function resolveRoute(input:{userId:string;keyId:string;modelId:string;protocol:RouteProtocol}):Promise<RouteSnapshot>{
 const [key]=await db.select({key:apiKeys,user:users}).from(apiKeys).innerJoin(users,eq(users.id,apiKeys.userId)).where(and(eq(apiKeys.id,input.keyId),eq(apiKeys.userId,input.userId)))
 if(!key||key.key.status!=='active'||key.user.status!=='active')throw new Error('密钥或用户不可用')
 const [row]=await db.select({binding:modelRoutes,model:models,group:productGroupSettings,check:modelPublishChecks}).from(modelRoutes)
  .innerJoin(models,eq(models.id,modelRoutes.modelRowId))
  .innerJoin(productGroupSettings,eq(productGroupSettings.groupId,modelRoutes.productGroup))
  .innerJoin(modelPublishChecks,eq(modelPublishChecks.id,modelRoutes.checkId))
  .where(and(eq(models.modelId,input.modelId),eq(modelRoutes.productGroup,key.key.productGroup)))
 if(!row)throw new Error('未配置明确的模型路由')
 const route=assertBinding(row.binding,row.model,row.group,row.check)
 if(route.protocol!==input.protocol)throw new Error('请求协议不匹配')
 if(route.mode==='real')evaluateLivePublish({prices:row.check.prices,costs:route.costs,version:route.priceVersion,contextWindow:row.model.contextWindow,maxPromptTokens:row.model.maxPricedPromptTokens,productGroup:route.productGroup})
 else evaluatePublish({prices:row.check.prices,costs:route.costs,version:route.priceVersion,contextWindow:row.model.contextWindow,maxPromptTokens:row.model.maxPricedPromptTokens,productGroup:route.productGroup,upstreamGroup:route.upstreamGroup,upstreamModel:route.upstreamModel,channelId:route.channelId,channels:await readDevChannels()})
 return route
}
/** 兼容 2B–2F 测试入口。 */
export const resolveMockRoute=resolveRoute
