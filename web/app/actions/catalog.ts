'use server'
import { getCurrentUser } from '@/lib/auth'
import { setCatalogVisibility } from '@/lib/pricing/catalog-store'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
export type CatalogState={ok:boolean;message:string}|undefined
export async function updateCatalog(_prev:CatalogState,form:FormData):Promise<CatalogState>{
 const user=await getCurrentUser()
 if(user?.role!=='admin')return {ok:false,message:'未授权'}
 const op=form.get('op');if(op!=='show'&&op!=='hide')return {ok:false,message:'操作无效'}
 const parsed=z.array(z.object({id:z.uuid(),version:z.number().int().min(0)})).min(1).max(1000).safeParse(form.getAll('selected').map(x=>{const [id,v]=String(x).split(':');return {id,version:Number(v)}}))
 if(!parsed.success)return {ok:false,message:'请选择有效模型'}
 try{const count=await setCatalogVisibility(parsed.data,op==='show');revalidatePath('/pricing');revalidatePath('/ops-2f8a/models');return {ok:true,message:'已更新 '+count+' 个模型的价格展示状态（不改变真实上架）'}}
 catch(e){return {ok:false,message:e instanceof Error?e.message:'保存失败'}}
}
