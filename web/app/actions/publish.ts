'use server'
import { getCurrentUser } from '@/lib/auth'
import { checkModel, approveMockCheck } from '@/lib/pricing/publish-store'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
export type PublishState={ok:boolean;message:string;checkId?:string;worstMargin?:number|null;targetMet?:boolean}|undefined
export async function runPublishCheck(_prev:PublishState,form:FormData):Promise<PublishState>{
 const user=await getCurrentUser();if(user?.role!=='admin')return {ok:false,message:'未授权'}
 const v=(k:string)=>String(form.get(k)??'').trim()
 const id=z.uuid().safeParse(v('id'))
 if(!id.success||!/^\d+$/.test(v('version'))||!/^\d+$/.test(v('channelId')))return {ok:false,message:'模型、版本或渠道编号无效'}
 try{
  const {check,report}=await checkModel({modelRowId:id.data,expectedVersion:Number(v('version')),productGroup:v('productGroup'),upstreamGroup:v('upstreamGroup'),upstreamModel:v('upstreamModel'),channelId:Number(v('channelId')),costs:{input:v('input'),output:v('output'),cacheRead:v('cacheRead')||null,cacheWrite:v('cacheWrite')||null},evidence:v('evidence'),actorId:user.id})
  revalidatePath('/ops-2f8a/models')
  return {ok:true,message:'模拟预检通过；尚未真实上架。',checkId:check.id,worstMargin:report.worstMargin,targetMet:report.targetMet}
 }catch(e){return {ok:false,message:e instanceof Error?e.message:'预检失败'}}
}
export async function confirmMockPublish(_prev:PublishState,form:FormData):Promise<PublishState>{
 const user=await getCurrentUser();if(user?.role!=='admin')return {ok:false,message:'未授权'}
 const id=z.uuid().safeParse(form.get('checkId'));if(!id.success)return {ok:false,message:'预检 ID 无效'}
 try{await approveMockCheck(id.data,user.id);revalidatePath('/ops-2f8a/models');return {ok:true,message:'模拟审批通过，真实模型仍下架。'}}
 catch(e){return {ok:false,message:e instanceof Error?e.message:'审批失败'}}
}
