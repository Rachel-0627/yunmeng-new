'use client'
import { useState } from 'react'
import { CATEGORIES,displayRate,type PublicPrice } from '@/lib/pricing/catalog'
import { UNIT_CATEGORY,type PublicUnitPrice } from '@/lib/pricing/unit-label'
import { UnitPriceTable } from './unit-price-table'
/** 分类筛选同时作用于按 Token 计价表和「生图与视频」表；选中的分类没有对应模型时整块隐藏。 */
export function PriceTable({rows,units=[]}:{rows:PublicPrice[];units?:PublicUnitPrice[]}){
 const [q,setQ]=useState(''),[cat,setCat]=useState('all')
 const match=(id:string,name:string)=>(id+' '+name).toLowerCase().includes(q.toLowerCase().trim())
 const filtered=cat===UNIT_CATEGORY?[]:rows.filter(r=>(cat==='all'||r.category===cat)&&match(r.modelId,r.displayName))
 const unitRows=cat==='all'||cat===UNIT_CATEGORY?units.filter(u=>match(u.modelId,u.displayName)):[]
 const showTokenTable=cat!==UNIT_CATEGORY&&(filtered.length>0||!unitRows.length)
 return <div className="space-y-5">
  <div className="flex flex-wrap gap-2">{['all',...CATEGORIES,...(units.length?[UNIT_CATEGORY]:[])].map(c=><button key={c} aria-pressed={cat===c} onClick={()=>setCat(c)} className={'rounded-lg px-4 py-2 text-sm border border-border '+(cat===c?'bg-fg text-bg':'bg-bg')}>{c==='all'?'全部模型':c}</button>)}</div>
  <input aria-label="搜索模型" value={q} onChange={e=>setQ(e.target.value)} placeholder="搜索模型名称或 ID" className="w-full max-w-md rounded-lg border border-border bg-bg px-4 py-2.5"/>
  {showTokenTable&&<div className="overflow-x-auto rounded-xl border border-border bg-bg"><table className="w-full min-w-[740px] text-sm"><thead className="bg-card text-muted text-left"><tr>{['模型','输入','输出','缓存读取','缓存写入','状态'].map(h=><th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead><tbody>{filtered.map(r=><tr key={r.modelId} className="border-t border-border"><td className="px-4 py-4"><div className="font-semibold">{r.displayName}</div><div className="text-xs text-muted">{r.modelId} · {r.category}</div></td>{(['input','output','cacheRead','cacheWrite'] as const).map(k=><td key={k} className="px-4 py-4 font-mono tabular-nums">{displayRate(r.prices[k])}</td>)}<td className="px-4 py-4 text-xs">{r.status==='on_sale'?<span className="text-accent font-medium">在售</span>:<span className="text-muted">价格预览 · 未开放</span>}</td></tr>)}</tbody></table>{!filtered.length&&<p className="p-8 text-center text-muted">暂无符合条件的已公开价格。</p>}</div>}
  <UnitPriceTable rows={unitRows}/>
  <p className="text-xs text-muted">— 表示不支持或未配置；¥0 表示零价。预览价格不代表已上架或支持调用。</p>
 </div>
}
