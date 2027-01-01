'use client'
import { useActionState,useState } from 'react'
import { updateCatalog } from '@/app/actions/catalog'
import { CATEGORIES,displayRate,type Category } from '@/lib/pricing/catalog'
import type { CnyPrices } from '@/lib/pricing/cny'
import Link from 'next/link'
import { Drawer } from './drawer'
import { CnyPriceForm } from './cny-price-form'
import { PublishCheck } from './publish-check'
type Row={id:string;modelId:string;displayName:string;category:Category;version:number;visible:boolean;prices:CnyPrices|null;live:boolean;upstreamId:string;maxPromptTokens:number|null;/** 这个价格版本最近一次模拟预检 */check:string|null}
export function ModelCatalog({rows,groups}:{rows:Row[];groups:{id:string;name:string}[]}){
 const [q,setQ]=useState(''),[cat,setCat]=useState('all'),[sale,setSale]=useState('all'),[selected,setSelected]=useState<string[]>([]),[editing,setEditing]=useState<string|null>(null)
 const [state,action,busy]=useActionState(updateCatalog,undefined)
 const edit=rows.find(r=>r.id===editing)
 const filtered=rows.filter(r=>(sale==='all'||r.live===(sale==='live'))&&(cat==='all'||r.category===cat)&&(r.modelId+' '+r.displayName).toLowerCase().includes(q.toLowerCase().trim()))
 const keys=filtered.map(r=>r.id+':'+r.version)
 const active=selected.filter(k=>rows.some(r=>k===r.id+':'+r.version))
 return <section className="space-y-4 rounded-xl border border-border p-5">
  <div className="flex flex-wrap justify-between gap-2"><h2 className="font-semibold">所有模型</h2><span className="text-sm text-muted">共 {rows.length} 个 · 在售 {rows.filter(r=>r.live).length} 个 · 公开预览 {rows.filter(r=>r.visible&&!r.live).length} 个</span></div>
  <div className="flex flex-wrap gap-2"><input aria-label="搜索模型" placeholder="搜索模型 ID 或名称" className="rounded-lg border border-border px-3 py-2" value={q} onChange={e=>setQ(e.target.value)}/><select aria-label="筛选模型系列" className="rounded-lg border border-border px-3" value={cat} onChange={e=>setCat(e.target.value)}><option value="all">全部系列</option>{CATEGORIES.map(c=><option key={c}>{c}</option>)}</select><select aria-label="按状态筛选" className="rounded-lg border border-border px-3" value={sale} onChange={e=>setSale(e.target.value)}><option value="all">全部状态</option><option value="live">在售</option><option value="off">未在售</option></select></div>
  <form action={action} className="space-y-3">
   {active.map(k=><input key={k} type="hidden" name="selected" value={k}/>)}
   <div className="flex flex-wrap items-center gap-2"><button type="button" className="rounded border border-border px-3 py-1.5" onClick={()=>setSelected(prev=>[...new Set([...prev,...keys])])}>选中筛选结果</button><button type="button" className="rounded border border-border px-3 py-1.5" onClick={()=>setSelected([])}>清空选择</button><button name="op" value="show" disabled={busy||!active.length} className="rounded bg-fg text-bg px-3 py-1.5 disabled:opacity-50">公开价格预览</button><button name="op" value="hide" disabled={busy||!active.length} className="rounded border border-border px-3 py-1.5 disabled:opacity-50">隐藏预览</button><span className="text-xs text-muted">已选 {active.length} 个</span></div>
   {state&&<p role="status" className="text-sm">{state.message}</p>}
   <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead className="bg-card text-left text-muted"><tr>{['选择','模型 / 系列','输入','输出','缓存读','缓存写','状态','操作'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{filtered.map(r=>{const k=r.id+':'+r.version;return <tr key={r.id} className="border-t border-border"><td className="p-2"><input aria-label={'选择 '+r.modelId} type="checkbox" checked={active.includes(k)} onChange={e=>setSelected(old=>e.target.checked?[...new Set([...old,k])]:old.filter(x=>x!==k))}/></td><td className="p-2"><div className="font-medium">{r.modelId}</div><div className="text-xs text-muted">{r.category} · 价格第 {r.version} 版</div></td>{(['input','output','cacheRead','cacheWrite'] as const).map(c=><td key={c} className="p-2 tabular-nums">{displayRate(r.prices?.[c]??null)}</td>)}<td className="p-2 text-xs">{r.live?<><span className="text-green-700 dark:text-green-400">在售</span><br/>价格已公开</>:<>未在售<br/>{r.visible?'已公开预览':'价格未公开'}</>}</td><td className="p-2"><button type="button" className="whitespace-nowrap underline underline-offset-2" onClick={()=>setEditing(r.id)}>编辑</button></td></tr>})}</tbody></table></div>
   {!filtered.length&&<p className="text-sm text-muted">没有符合条件的模型。</p>}
  </form>
  {edit&&<Drawer key={edit.id} title={edit.modelId} onClose={()=>setEditing(null)}>
   <p className="text-sm text-muted">{edit.category} · {edit.live?'在售':'未在售'} · 价格第 {edit.version} 版</p>
   {edit.live?<p className="mt-4">在售模型不能在这里改价。请到 <Link href="/ops-2f8a/prices" className="underline">模型售价</Link> 页改，保存后保持在售。</p>
   :<><h3 className="mt-5 font-semibold">标准价（元 / 百万 Token）</h3><p className="mb-3 mt-1 text-sm text-muted">保存后价格预览会先隐藏，要重新公开。</p><CnyPriceForm id={edit.id} version={edit.version} prices={edit.prices} maxPromptTokens={edit.maxPromptTokens}/>
   {edit.check&&<p className="mt-4 text-sm text-muted">最近的模拟预检：{edit.check==='mock_approved'?'已确认':'已检查'}（只是记录，不代表能卖）</p>}
   <PublishCheck key={edit.version} id={edit.id} version={edit.version} model={edit.upstreamId} groups={groups}/></>}
  </Drawer>}
 </section>
}
