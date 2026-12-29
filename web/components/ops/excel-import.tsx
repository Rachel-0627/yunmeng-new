'use client'
import { useActionState } from 'react'
import { previewImport, confirmImport } from '@/app/actions/excel-import'
export function ExcelImport(){
  const [preview,upload,pending]=useActionState(previewImport,undefined)
  return <details className="rounded-xl border border-border p-5">
    <summary className="cursor-pointer font-semibold">用 Excel 批量导入价格</summary><div className="mt-4 space-y-4">
    <p className="text-sm">仅单工作表 .xlsx（≤1 MB）；先预览，确认后保存草稿。价格单位：元/百万 Token。新模型要到「路由绑定」配好上游才能卖，表里没有的模型不会删除。</p>
    <a className="underline text-sm" href="/ops-2f8a/excel-template">下载 Excel 模板</a>
    <form action={upload} className="flex flex-wrap gap-2"><input name="file" type="file" className="max-w-full" accept=".xlsx" required/><button disabled={pending} className="rounded border px-3">上传并预览</button></form>
    {preview&&<p role="status">{preview.message}</p>}
    {preview?.ok&&preview.rows&&preview.counts&&preview.batchId&&<Batch key={preview.batchId} batchId={preview.batchId} rows={preview.rows} counts={preview.counts}/>}
    {preview?.ok&&preview.skipped&&preview.skipped.length>0&&<Skipped rows={preview.skipped}/>}
  </div></details>
}
import type { PreviewRow,ImportCounts,SkippedRow } from '@/lib/pricing/excel/types'
function Skipped({rows}:{rows:SkippedRow[]}){
  return <details className="rounded border p-3 text-sm"><summary>{rows.length} 个按张、按秒、按条计价的模型（确认导入后在「按张/按秒」页配置上游与成本再上线）</summary>
    <table className="mt-2 w-full"><thead><tr>{['行号','模型','分节','原因'].map(h=><th className="p-1 text-left" key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr className="border-t" key={r.modelId}><td className="p-1">{r.row}</td><td className="p-1">{r.modelId}</td><td className="p-1">{r.section}</td><td className="p-1">{r.reason}</td></tr>)}</tbody></table></details>
}
function Batch({batchId,rows,counts}:{batchId:string;rows:PreviewRow[];counts:ImportCounts}){
  const [result,confirm,busy]=useActionState(confirmImport,undefined)
  const labels={new:'新增',changed:'更新',unchanged:'不变',blocked:'阻止'}
  return <div className="space-y-3"><p>新增 {counts.new} · 更新 {counts.changed} · 不变 {counts.unchanged} · 阻止 {counts.blocked}</p>
    <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr>{['行号','模型','操作','原价格（输入/输出/缓存读/缓存写）','新价格（输入/输出/缓存读/缓存写）'].map(h=><th className="p-2 text-left" key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr className="border-t" key={r.modelId}><td>{r.row}</td><td className="p-2">{r.modelId}</td><td>{labels[r.operation]} {r.reason}</td><td>{r.before?Object.values(r.before).map(v=>v??'—').join(' / '):'—'}</td><td>{Object.values(r.prices).map(v=>v??'—').join(' / ')}</td></tr>)}</tbody></table></div>
    <form action={confirm}><input type="hidden" name="batchId" value={batchId}/><button disabled={busy||counts.blocked>0||result?.committed} className="rounded border px-3 py-2 disabled:opacity-50">确认保存草稿</button></form>
    {result&&<p role="status">{result.message}</p>}
  </div>
}
