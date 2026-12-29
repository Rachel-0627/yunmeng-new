'use client'
import { useActionState,useState } from 'react'
import { saveRouteDraft,approveRoute,liveCheckRoute,approveLive,suspendLive } from '@/app/actions/routes'
import type { RouteConfig } from '@/lib/gateway/route-types'
import type { Line,LineState } from '@/lib/db/queries/ops-lines'
import { Drawer } from './drawer'
type Model={id:string;name:string;version:number;live:boolean}
type Group={id:string;protocol:string}
type Draft={id:string;modelRowId:string;productGroup:string;revision:number;priceVersion:number;config:RouteConfig;status:string;checkId:string|null}
type Check={id:string;modelRowId:string;productGroup:string;version:number;source:string}
const STATE:Record<LineState,[string,string]>={live:['能用','bg-emerald-600/10 text-emerald-700 dark:text-emerald-400'],broken:['在线但用不了','bg-red-500/10 text-red-600'],suspended:['已下线','bg-[var(--fg)]/5 text-muted'],draft:['草稿','bg-[var(--fg)]/5 text-muted'],mock:['模拟','bg-[var(--fg)]/5 text-muted']}
const STATUS:Record<string,string>={draft:'草稿，还没上线',live:'在线',suspended:'已下线',mock_ready:'模拟已确认'}
type Pick={model:string;group:string}
/** 上面是所有模型的绑定情况，点一条从右边打开配置。 */
export function RouteForm({models,groups,drafts,checks,lines,group}:{models:Model[];groups:Group[];drafts:Draft[];checks:Check[];lines:Line[];group?:string}){
 const [q,setQ]=useState(''),[show,setShow]=useState('all'),[only,setOnly]=useState(group??''),[pick,setPick]=useState<Pick|null>(null)
 const rows=models.map(m=>{const own=lines.filter(l=>l.modelRowId===m.id);return {...m,lines:own,kind:own.some(l=>l.state==='live')?'live':own.length?'off':'none'}})
 const count=(k:string)=>rows.filter(r=>r.kind===k).length
 const shown=rows.filter(r=>(show==='all'||r.kind===show)&&(!only||r.lines.some(l=>l.group===only))&&r.name.toLowerCase().includes(q.trim().toLowerCase()))
 const m=models.find(x=>x.id===pick?.model),g=groups.find(x=>x.id===pick?.group),current=drafts.find(d=>d.modelRowId===pick?.model&&d.productGroup===pick?.group)
 if(!models.length||!groups.length)return <p>请先导入模型并创建产品分组。</p>
 return <div className="space-y-4">
 <div className="flex flex-wrap gap-2" role="group" aria-label="按绑定情况筛选">{[['all','全部',rows.length],['live','能用',count('live')],['off','绑了但没有能用的',count('off')],['none','还没绑',count('none')]].map(([k,label,n])=><button key={k} type="button" aria-pressed={show===k} onClick={()=>setShow(String(k))} className={'rounded-lg border px-3 py-1.5 text-sm '+(show===k?'border-[var(--accent)] font-medium text-[var(--accent)]':'border-border')}>{label} {n}</button>)}</div>
 <div className="flex flex-wrap gap-2"><input aria-label="搜索模型" placeholder="搜索模型 ID" value={q} onChange={e=>setQ(e.target.value)} className="rounded-lg border border-border px-3 py-2"/><select aria-label="按分组筛选" value={only} onChange={e=>setOnly(e.target.value)} className="rounded-lg border border-border px-3"><option value="">全部分组</option>{groups.map(x=><option key={x.id} value={x.id}>{x.id}</option>)}</select></div>
 {shown.length?<div className="overflow-x-auto rounded-xl border border-border"><table className="w-full min-w-[760px] text-[15px]"><thead className="bg-card text-left text-muted"><tr>{['模型','绑定的分组（点开配置）',''].map(h=><th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead><tbody>{shown.map(r=><tr key={r.id} className="border-t border-border align-top"><td className="px-4 py-3"><div className="font-medium break-all">{r.name}</div><div className="text-sm text-muted">{r.live?'在售':'未在售'}</div></td>
  <td className="px-4 py-3">{r.lines.length?<div className="flex flex-wrap gap-2">{r.lines.map(l=><button key={l.group} type="button" title={l.origin} onClick={()=>setPick({model:r.id,group:l.group})} className="flex items-center gap-2 rounded-lg border border-border px-3 py-1 hover:border-[var(--accent)]">{l.group}<span className={'rounded-full px-2 text-sm '+STATE[l.state][1]}>{STATE[l.state][0]}</span></button>)}</div>:<span className="text-muted">还没绑</span>}</td>
  <td className="px-4 py-3 text-right"><button type="button" className="whitespace-nowrap underline underline-offset-2" onClick={()=>setPick({model:r.id,group:''})}>绑到分组</button></td></tr>)}</tbody></table></div>:<p className="text-muted">没有符合条件的模型。</p>}
 {pick&&m&&<Drawer key={pick.model} title={'路由：'+m.name} onClose={()=>setPick(null)}><div className="space-y-4">
  <label className="block">产品分组<select className="block w-full rounded border p-2" value={pick.group} onChange={e=>setPick({...pick,group:e.target.value})}><option value="">请选择</option>{groups.map(x=>{const l=lines.find(y=>y.modelRowId===m.id&&y.group===x.id);return <option key={x.id} value={x.id}>{x.id} · {x.protocol==='anthropic'?'Anthropic':'OpenAI'} 格式 · {l?STATE[l.state][0]:'还没绑'}</option>})}</select></label>
  {g&&<Editor key={m.id+':'+g.id+':'+(current?.revision??0)+':'+m.version} model={m} group={g} current={current} checks={checks.filter(c=>c.modelRowId===m.id&&c.productGroup===g.id&&c.version===m.version)}/>}
 </div></Drawer>}
 </div>
}
function Editor({model,group,current,checks}:{model:Model;group:Group;current?:Draft;checks:Check[]}){
 const [mode,setMode]=useState(current?.config.mode??'mock')
 const [state,save,busy]=useActionState(saveRouteDraft,undefined)
 const [approved,approve,waiting]=useActionState(approveRoute,undefined)
 const c=current?.config
 return <section className="space-y-4"><p className="text-sm">现在：{current?(STATUS[current.status]??current.status)+'（第 '+current.revision+' 版）':'还没绑'}。{current?'保存会创建新版本，并停用现在这一版，要重新探测和审批才能上线。':'保存后是草稿，探测并审批后才上线。'}</p>
 <form action={save} className="grid gap-3 sm:grid-cols-2">
 <input type="hidden" name="modelRowId" value={model.id}/><input type="hidden" name="productGroup" value={group.id}/><input type="hidden" name="expectedRevision" value={current?.revision??0}/><input type="hidden" name="expectedPriceVersion" value={model.version}/><input type="hidden" name="protocol" value={group.protocol}/>
 <label>环境<select className="block w-full rounded border p-2" name="mode" value={mode} onChange={e=>setMode(e.target.value as 'mock'|'real')}><option value="mock">模拟</option><option value="real">真实上游（探测并审批后上线）</option></select></label>
 <label>密钥放在哪个请求头<select className="block w-full rounded border p-2" name="authStyle" defaultValue={c?.authStyle??'bearer'}><option value="bearer">Authorization: Bearer（多数上游）</option><option value="x-api-key">x-api-key</option><option value="raw">Authorization（不带 Bearer）</option></select></label>
 {mode==='mock'?<><input type="hidden" name="provider" value="local-mock"/><input type="hidden" name="origin" value="http://127.0.0.1:55440"/><p className="text-sm sm:col-span-2">本机模拟服务；不读取上游密钥。</p></>:<><label>供应商标识<input name="provider" required defaultValue={c?.mode==='real'?c.provider:''} className="block w-full rounded border p-2"/></label><label>HTTPS 根地址<input name="origin" required defaultValue={c?.mode==='real'?c.origin:''} className="block w-full rounded border p-2"/></label><label className="sm:col-span-2">密钥位置（YUNMENG_ROUTE_KEY_xxx 环境变量，或 secret:ROUTE_KEY_xxx 后台加密保存的密钥；不要填密钥本身）<input name="credentialRef" required placeholder="YUNMENG_ROUTE_KEY_EXAMPLE" defaultValue={c?.credentialRef??''} className="block w-full rounded border p-2"/></label></>}
 <label>上游分组<input name="upstreamGroup" required defaultValue={c?.upstreamGroup??''} className="block w-full rounded border p-2"/></label><label>上游模型 ID<input name="upstreamModel" required defaultValue={c?.upstreamModel??model.name} className="block w-full rounded border p-2"/></label><label>渠道 ID<input name="channelId" type="number" min={1} required defaultValue={c?.channelId??''} className="block w-full rounded border p-2"/></label>
 {([['input','输入成本'],['output','输出成本'],['cacheRead','缓存读成本'],['cacheWrite','缓存写成本']] as const).map(([k,label])=><label key={k}>{label}（元 / 百万 Token）<input name={k} inputMode="decimal" required={k==='input'||k==='output'} defaultValue={c?.costs[k]??''} className="block w-full rounded border p-2"/></label>)}
 <label className="sm:col-span-2">成本来源说明<input name="evidence" required minLength={5} maxLength={500} defaultValue={c?.evidence??''} className="block w-full rounded border p-2"/></label>
 <button disabled={busy} onClick={e=>{if(current?.status==='live'&&!window.confirm(`${model.name} 在分组 ${group.id} 的路由正在线上使用。保存新草稿会马上停用它，重新探测并审批后才能恢复。确认保存？`))e.preventDefault()}} className="rounded border p-2">保存新路由草稿</button></form>
 {state&&<p role="status">{state.message}</p>}
 {current?.status==='draft'&&current.config.mode==='mock'&&current.priceVersion===model.version&&<form action={approve} className="space-y-2"><input type="hidden" name="id" value={current.id}/><input type="hidden" name="revision" value={current.revision}/><label>已审批的模拟证据<select name="checkId" required className="block w-full rounded border p-2"><option value="">请选择</option>{checks.filter(x=>x.source==='mock').map(x=><option key={x.id} value={x.id}>{x.id}</option>)}</select></label><button disabled={waiting||!checks.length} className="rounded border p-2">确认模拟绑定</button></form>}
 {approved&&<p role="status">{approved.message}</p>}
 {current&&current.config.mode==='real'&&<LiveControls name={model.name} current={current} checks={checks.filter(x=>x.source==='live')} fresh={current.priceVersion===model.version}/>}
 </section>
}
function LiveControls({name,current,checks,fresh}:{name:string;current:Draft;checks:Check[];fresh:boolean}){
 const [probed,probe,probing]=useActionState(liveCheckRoute,undefined)
 const [approved,approve,approving]=useActionState(approveLive,undefined)
 const [suspended,suspend,suspending]=useActionState(suspendLive,undefined)
 return <div className="space-y-3 rounded border border-border p-3"><p className="text-sm font-medium">真实上游：{current.config.origin} · {STATUS[current.status]??current.status}</p>
 {current.status==='draft'&&fresh&&<><form action={probe}><input type="hidden" name="id" value={current.id}/><button disabled={probing} className="rounded border p-2">{probing?'探测中…':'真实探测（发送一次极小请求）'}</button></form>{probed&&<p role="status">{probed.message}</p>}
 <form action={approve} className="space-y-2"><input type="hidden" name="id" value={current.id}/><input type="hidden" name="revision" value={current.revision}/><label>真实探测证据<select name="checkId" required className="block w-full rounded border p-2"><option value="">请选择</option>{checks.map(x=><option key={x.id} value={x.id}>{x.id}</option>)}</select></label><button disabled={approving||!checks.length} className="rounded border p-2">审批上线</button></form>{approved&&<p role="status">{approved.message}</p>}</>}
 {current.status==='live'&&<form action={suspend}><input type="hidden" name="id" value={current.id}/><button disabled={suspending} onClick={e=>{if(!window.confirm(`确认下线 ${name} 在分组 ${current.productGroup} 的路由？这个分组的客户会马上不能调用它。如果它没有其他在线路由，模型会一起下架。`))e.preventDefault()}} className="rounded border p-2">下线此路由</button>{suspended&&<p role="status">{suspended.message}</p>}</form>}
 </div>
}
