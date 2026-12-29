'use server'
import { getCurrentUser } from '@/lib/auth'
import { previewExcel, commitExcel } from '@/lib/pricing/excel/store'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import type { PreviewRow, ImportCounts, SkippedRow } from '@/lib/pricing/excel/types'
export type ExcelState={ok:boolean;message:string;batchId?:string;rows?:PreviewRow[];counts?:ImportCounts;skipped?:SkippedRow[];committed?:boolean}|undefined
export async function previewImport(_prev:ExcelState,form:FormData):Promise<ExcelState>{
  const user=await getCurrentUser()
  if(user?.role!=='admin')return {ok:false,message:'未授权'}
  const file=form.get('file')
  if(!(file instanceof File)||!file.name.toLowerCase().endsWith('.xlsx')||file.size>1024*1024||!file.size)return {ok:false,message:'请选择不超过 1MB 的 .xlsx 文件'}
  try{
    const p=await previewExcel(new Uint8Array(await file.arrayBuffer()),user.id)
    return {ok:true,message:'校验通过，请核对预览。'+(p.unitRows.length?'另有 '+p.unitRows.length+' 个按张/秒/条计价的模型将导入为草稿（在「按张/按秒」页配置上游与成本后上线）。':''),batchId:p.id,rows:p.rows,counts:p.counts,skipped:p.skipped}
  }catch(e){return {ok:false,message:e instanceof Error?e.message.slice(0,240):'导入校验失败'}}
}
export async function confirmImport(_prev:ExcelState,form:FormData):Promise<ExcelState>{
  const user=await getCurrentUser()
  if(user?.role!=='admin')return {ok:false,message:'未授权'}
  const id=z.uuid().safeParse(form.get('batchId'))
  if(!id.success)return {ok:false,message:'批次无效'}
  try{
    const result=await commitExcel(id.data,user.id)
    revalidatePath('/ops-2f8a/models')
    return {ok:true,committed:true,counts:result.counts,message:result.replayed?'此批次已经保存，无重复修改。':'已保存全部草稿，未上架。'}
  }catch(e){return {ok:false,message:e instanceof Error?e.message.slice(0,240):'保存失败，未写入任何模型'}}
}
