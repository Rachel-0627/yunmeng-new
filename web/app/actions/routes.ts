'use server'
import { getCurrentUser } from '@/lib/auth'
import { saveRoute,approveMockRoute } from '@/lib/gateway/route-store'
import type { RouteConfig } from '@/lib/gateway/route-types'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { modelRoutes } from '@/lib/db/schema'
import { runLiveCheck,approveLiveRoute,suspendLiveRoute } from '@/lib/gateway/live-check'
export type RouteState={ok:boolean;message:string}|undefined
export async function saveRouteDraft(_prev:RouteState,form:FormData):Promise<RouteState>{
 const user=await getCurrentUser();if(user?.role!=='admin')return {ok:false,message:'未授权'}
 const v=(k:string)=>String(form.get(k)??'').trim()
 const parsed=z.object({modelRowId:z.uuid(),productGroup:z.string().min(1),expectedRevision:z.number().int().nonnegative(),expectedPriceVersion:z.number().int().positive(),mode:z.enum(['mock','real']),protocol:z.enum(['openai','anthropic']),authStyle:z.enum(['bearer','x-api-key','raw'])}).safeParse({modelRowId:v('modelRowId'),productGroup:v('productGroup'),expectedRevision:Number(v('expectedRevision')),expectedPriceVersion:Number(v('expectedPriceVersion')),mode:v('mode'),protocol:v('protocol'),authStyle:v('authStyle')})
 if(!parsed.success)return {ok:false,message:'路由参数无效'}
 const d=parsed.data
 const config:RouteConfig={mode:d.mode,provider:v('provider'),origin:v('origin'),upstreamGroup:v('upstreamGroup'),upstreamModel:v('upstreamModel'),channelId:Number(v('channelId')),protocol:d.protocol,authStyle:d.authStyle,credentialRef:v('credentialRef')||null,costs:{input:v('input'),output:v('output'),cacheRead:v('cacheRead')||null,cacheWrite:v('cacheWrite')||null},evidence:v('evidence')}
 try{const r=await saveRoute({modelRowId:d.modelRowId,productGroup:d.productGroup,expectedRevision:d.expectedRevision,expectedPriceVersion:d.expectedPriceVersion,config,actorId:user.id});revalidatePath('/ops-2f8a/routes');return {ok:true,message:'已保存路由草稿 v'+r.revision+(d.mode==='real'?'，请先真实探测再审批上线':'')}}
 catch(e){return {ok:false,message:e instanceof Error?e.message.slice(0,240):'保存失败'}}
}
export async function approveRoute(_prev:RouteState,form:FormData):Promise<RouteState>{
 const user=await getCurrentUser();if(user?.role!=='admin')return {ok:false,message:'未授权'}
 const parsed=z.object({id:z.uuid(),revision:z.number().int().positive(),checkId:z.uuid()}).safeParse({id:form.get('id'),revision:Number(form.get('revision')),checkId:form.get('checkId')})
 if(!parsed.success)return {ok:false,message:'审批参数无效'}
 try{await approveMockRoute({...parsed.data,actorId:user.id});revalidatePath('/ops-2f8a/routes');return {ok:true,message:'模拟路由已确认；真实调用仍关闭'}}
 catch(e){return {ok:false,message:e instanceof Error?e.message.slice(0,240):'审批失败'}}
}
/** 3A：真实路由草稿 → 真实探测（会对上游发一次极小请求）。 */
export async function liveCheckRoute(_prev:RouteState,form:FormData):Promise<RouteState>{
 const user=await getCurrentUser();if(user?.role!=='admin')return {ok:false,message:'未授权'}
 const id=z.uuid().safeParse(form.get('id'));if(!id.success)return {ok:false,message:'参数无效'}
 try{
  const [binding]=await db.select().from(modelRoutes).where(eq(modelRoutes.id,id.data))
  if(!binding||binding.status!=='draft'||binding.config.mode!=='real')return {ok:false,message:'只能探测真实路由草稿'}
  const r=await runLiveCheck({modelRowId:binding.modelRowId,productGroup:binding.productGroup,expectedVersion:binding.priceVersion,config:binding.config,actorId:user.id})
  revalidatePath('/ops-2f8a/routes')
  return {ok:true,message:`探测通过：${r.probe.returnedModel}，${r.probe.latencyMs}ms，用量 ${r.probe.usage.input}/${r.probe.usage.output}；最差毛利 ${r.report.worstMargin?.toFixed(1)??'—'}%。证据 30 分钟内有效，请审批上线。`}
 }catch(e){return {ok:false,message:e instanceof Error?e.message.slice(0,240):'探测失败'}}
}
export async function approveLive(_prev:RouteState,form:FormData):Promise<RouteState>{
 const user=await getCurrentUser();if(user?.role!=='admin')return {ok:false,message:'未授权'}
 const parsed=z.object({id:z.uuid(),revision:z.number().int().positive(),checkId:z.uuid()}).safeParse({id:form.get('id'),revision:Number(form.get('revision')),checkId:form.get('checkId')})
 if(!parsed.success)return {ok:false,message:'审批参数无效'}
 try{await approveLiveRoute({...parsed.data,actorId:user.id});revalidatePath('/ops-2f8a/routes');return {ok:true,message:'真实路由已上线，模型已在售'}}
 catch(e){return {ok:false,message:e instanceof Error?e.message.slice(0,240):'审批失败'}}
}
export async function suspendLive(_prev:RouteState,form:FormData):Promise<RouteState>{
 const user=await getCurrentUser();if(user?.role!=='admin')return {ok:false,message:'未授权'}
 const id=z.uuid().safeParse(form.get('id'));if(!id.success)return {ok:false,message:'参数无效'}
 try{await suspendLiveRoute({id:id.data,actorId:user.id});revalidatePath('/ops-2f8a/routes');return {ok:true,message:'已下线'}}
 catch(e){return {ok:false,message:e instanceof Error?e.message.slice(0,240):'下线失败'}}
}
