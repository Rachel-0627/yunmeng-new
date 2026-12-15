'use server'
import { getCurrentUser } from '@/lib/auth'
import { moveStaleMockToReview,reconcileMockRequest } from '@/lib/gateway/reconcile'
import { reconcileUnitRequest,promoteStaleUnit } from '@/lib/billing/unit'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
export type ReviewState={ok:boolean;message:string}|undefined
export async function reviewRequest(_prev:ReviewState,form:FormData):Promise<ReviewState>{
 const actor=await getCurrentUser()
 if(actor?.role!=='admin')return {ok:false,message:'未授权'}
 const id=z.uuid().safeParse(form.get('requestId'))
 const decision=form.get('decision')
 if(!id.success||!['promote','release','settle'].includes(String(decision))||form.get('confirmed')!=='yes')return {ok:false,message:'参数无效，请核对并确认'}
 try{
  if(form.get('kind')==='unit'){
   if(decision==='promote')await promoteStaleUnit(id.data,actor.id)
   else{
    const raw=String(form.get('units')??'')
    if(decision==='settle'&&(!/^\d{1,5}$/.test(raw)||Number(raw)<1))throw new Error('实际单位必须为正整数')
    await reconcileUnitRequest(id.data,{actorId:actor.id,evidence:String(form.get('evidence')??'').trim()},decision==='release'?0:Number(raw))
   }
  }
  else if(decision==='promote')await moveStaleMockToReview(id.data,actor.id)
  else{
   const proof={actorId:actor.id,evidence:String(form.get('evidence')??'').trim()}
   if(decision==='release')await reconcileMockRequest(id.data,proof,{kind:'release'})
   else{
    const read=(k:string)=>{const v=String(form.get(k)??'');if(!/^\d{1,8}$/.test(v))throw new Error('四类 Token 用量必须明确填写非负整数');return Number(v)}
    await reconcileMockRequest(id.data,proof,{kind:'settle',usage:{input:read('input'),output:read('output'),cacheRead:read('cacheRead'),cacheWrite:read('cacheWrite')}})
   }
  }
  revalidatePath('/ops-2f8a/reviews');return {ok:true,message:'已记录处理结果'}
 }catch(e){return {ok:false,message:e instanceof Error?e.message.slice(0,200):'处理失败，未确认结算'}}
}
