'use client'
import { useActionState,useState } from 'react'
import { updateCatalog } from '@/app/actions/catalog'
import { CATEGORIES,displayRate,type Category } from '@/lib/pricing/catalog'
import type { CnyPrices } from '@/lib/pricing/cny'
type Row={id:string;modelId:string;displayName:string;category:Category;version:number;visible:boolean;prices:CnyPrices|null;group:string;live:boolean}
export function ModelCatalog({rows}:{rows:Row[]}){
 const [q,setQ]=useState(''),[cat,setCat]=useState('all'),[selected,setSelected]=useState<string[]>([])
 const [state,action,busy]=useActionState(updateCatalog,undefined)
 const filtered=rows.filter(r=>(cat==='all'||r.category===cat)&&(r.modelId+' '+r.displayName).toLowerCase().includes(q.toLowerCase().trim()))
 const keys=filtered.map(r=>r.id+':'+r.version)
 const active=selected.filter(k=>rows.some(r=>k===r.id+':'+r.version))
 return <section className="space-y-4 rounded-xl border border-border p-5">
  <div className="flex flex-wrap justify-between gap-2"><h2 className="font-semibold">模型目录</h2><span className="text-sm text-muted">共 {rows.length} 个 · 在售 {rows.filter(r=>r.live).length} 个 · 公开预览 {rows.filter(r=>r.visible&&!r.live).length} 个</span></div>
  <div className="flex flex-wrap gap-2"><input aria-label="搜索模型" placeholder="搜索模型 ID 或名称" className="rounded-lg border border-border px-3 py-2" value={q} onChange={e=>setQ(e.target.value)}/><select aria-label="筛选模型系列" className="rounded-lg border border-border px-3" value={cat} onChange={e=>setCat(e.target.value)}><option value="all">全部系列</option>{CATEGORIES.map(c=><option key={c}>{c}</option>)}</select></div>
  <form action={action} className="space-y-3">
   {active.map(k=><input key={k} type="hidden" name="selected" value={k}/>)}
   <div className="flex flex-wrap items-center gap-2"><button type="button" className="rounded border border-border px-3 py-1.5" onClick={()=>setSelected(prev=>[...new Set([...prev,...keys])])}>选中筛选结果</button><button type="button" className="rounded border border-border px-3 py-1.5" onClick={()=>setSelected([])}>清空选择</button><button name="op" value="show" disabled={busy||!active.length} className="rounded bg-fg text-bg px-3 py-1.5 disabled:opacity-50">公开价格预览</button><button name="op" value="hide" disabled={busy||!active.length} className="rounded border border-border px-3 py-1.5 disabled:opacity-50">隐藏预览</button><span className="text-xs text-muted">已选 {active.length} 个</span></div>
   {state&&<p role="status" className="text-sm">{state.message}</p>}
   <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead className="bg-card text-left text-muted"><tr>{['选择','模型 / 系列','输入','输出','缓存读','缓存写','状态','操作'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{filtered.map(r=>{const k=r.id+':'+r.version;return <tr key={r.id} className="border-t border-border"><td className="p-2"><input aria-label={'选择 '+r.modelId} type="checkbox" checked={active.includes(k)} onChange={e=>setSelected(old=>e.target.checked?[...new Set([...old,k])]:old.filter(x=>x!==k))}/></td><td className="p-2"><div className="font-medium">{r.modelId}</div><div className="text-xs text-muted">{r.category} · v{r.version} · {r.group}</div></td>{(['input','output','cacheRead','cacheWrite'] as const).map(c=><td key={c} className="p-2 tabular-nums">{displayRate(r.prices?.[c]??null)}</td>)}<td className="p-2 text-xs">{r.live?<><span className="text-green-700 dark:text-green-400">在售</span><br/>价格已公开</>:<>未在售<br/>{r.visible?'已公开预览':'价格未公开'}</>}</td><td className="p-2"><a className="underline" href={'#model-'+r.id}>编辑</a></td></tr>})}</tbody></table></div>
   {!filtered.length&&<p className="text-sm text-muted">没有符合条件的模型。</p>}
  </form>
 </section>
}
