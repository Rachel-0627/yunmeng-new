'use client'
import { useActionState,useState } from 'react'
import { saveRouteDraft,approveRoute,liveCheckRoute,approveLive,suspendLive } from '@/app/actions/routes'
import type { RouteConfig } from '@/lib/gateway/route-types'
type Model={id:string;name:string;version:number}
type Group={id:string;protocol:string}
type Draft={id:string;modelRowId:string;productGroup:string;revision:number;priceVersion:number;config:RouteConfig;status:string;checkId:string|null}
type Check={id:string;modelRowId:string;productGroup:string;version:number;source:string}
export function RouteForm({models,groups,drafts,checks}:{models:Model[];groups:Group[];drafts:Draft[];checks:Check[]}){
 const [model,setModel]=useState(models[0]?.id??''),[group,setGroup]=useState(groups[0]?.id??'')
 const current=drafts.find(d=>d.modelRowId===model&&d.productGroup===group)
 const m=models.find(x=>x.id===model),g=groups.find(x=>x.id===group)
 return <div className="space-y-5"><div className="grid gap-3 sm:grid-cols-2"><label>模型<select className="block w-full rounded border p-2" value={model} onChange={e=>setModel(e.target.value)}>{models.map(x=><option key={x.id} value={x.id}>{x.name} · 价格 v{x.version}</option>)}</select></label><label>产品分组<select className="block w-full rounded border p-2" value={group} onChange={e=>setGroup(e.target.value)}>{groups.map(x=><option key={x.id} value={x.id}>{x.id} · {x.protocol}</option>)}</select></label></div>
 {m&&g?<Editor key={model+':'+group+':'+(current?.revision??0)+':'+m.version} model={m} group={g} current={current} checks={checks.filter(c=>c.modelRowId===model&&c.productGroup===group&&c.version===m.version)}/>:<p>请先导入模型并创建待验证产品分组。</p>}
 </div>
}
function Editor({model,group,current,checks}:{model:Model;group:Group;current?:Draft;checks:Check[]}){
 const [mode,setMode]=useState(current?.config.mode??'mock')
 const [state,save,busy]=useActionState(saveRouteDraft,undefined)
 const [approved,approve,waiting]=useActionState(approveRoute,undefined)
 const c=current?.config
 return <section className="rounded-xl border border-border p-4 space-y-4"><p className="text-sm">当前绑定：{current?'v'+current.revision+' · '+current.status:'未配置'}。保存会创建新版本，并停用当前这一版，要重新审批才能上线。</p>
 <form action={save} className="grid gap-3 sm:grid-cols-2">
 <input type="hidden" name="modelRowId" value={model.id}/><input type="hidden" name="productGroup" value={group.id}/><input type="hidden" name="expectedRevision" value={current?.revision??0}/><input type="hidden" name="expectedPriceVersion" value={model.version}/><input type="hidden" name="protocol" value={group.protocol}/>
 <label>环境<select className="block w-full rounded border p-2" name="mode" value={mode} onChange={e=>setMode(e.target.value as 'mock'|'real')}><option value="mock">模拟</option><option value="real">真实上游（探测并审批后上线）</option></select></label>
 <label>鉴权方式<select className="block w-full rounded border p-2" name="authStyle" defaultValue={c?.authStyle??'bearer'}><option value="bearer">Bearer</option><option value="x-api-key">x-api-key</option><option value="raw">Raw</option></select></label>
 {mode==='mock'?<><input type="hidden" name="provider" value="local-mock"/><input type="hidden" name="origin" value="http://127.0.0.1:55440"/><p className="text-sm sm:col-span-2">本机模拟服务；不读取上游密钥。</p></>:<><label>供应商标识<input name="provider" required defaultValue={c?.mode==='real'?c.provider:''} className="block w-full rounded border p-2"/></label><label>HTTPS 根地址<input name="origin" required defaultValue={c?.mode==='real'?c.origin:''} className="block w-full rounded border p-2"/></label><label className="sm:col-span-2">凭据引用（YUNMENG_ROUTE_KEY_xxx 环境变量，或 secret:ROUTE_KEY_xxx 后台加密密钥；不要填真实密钥）<input name="credentialRef" required placeholder="YUNMENG_ROUTE_KEY_EXAMPLE" defaultValue={c?.credentialRef??''} className="block w-full rounded border p-2"/></label></>}
 <label>上游分组<input name="upstreamGroup" required defaultValue={c?.upstreamGroup??''} className="block w-full rounded border p-2"/></label><label>上游模型 ID<input name="upstreamModel" required defaultValue={c?.upstreamModel??model.name} className="block w-full rounded border p-2"/></label><label>渠道 ID<input name="channelId" type="number" min={1} required defaultValue={c?.channelId??''} className="block w-full rounded border p-2"/></label>
 {([['input','输入成本'],['output','输出成本'],['cacheRead','缓存读成本'],['cacheWrite','缓存写成本']] as const).map(([k,label])=><label key={k}>{label}（元/M）<input name={k} inputMode="decimal" required={k==='input'||k==='output'} defaultValue={c?.costs[k]??''} className="block w-full rounded border p-2"/></label>)}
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
 return <div className="space-y-3 rounded border border-border p-3"><p className="text-sm font-medium">真实上游：{current.config.origin} · {current.status}</p>
 {current.status==='draft'&&fresh&&<><form action={probe}><input type="hidden" name="id" value={current.id}/><button disabled={probing} className="rounded border p-2">{probing?'探测中…':'真实探测（发送一次极小请求）'}</button></form>{probed&&<p role="status">{probed.message}</p>}
 <form action={approve} className="space-y-2"><input type="hidden" name="id" value={current.id}/><input type="hidden" name="revision" value={current.revision}/><label>真实探测证据<select name="checkId" required className="block w-full rounded border p-2"><option value="">请选择</option>{checks.map(x=><option key={x.id} value={x.id}>{x.id}</option>)}</select></label><button disabled={approving||!checks.length} className="rounded border p-2">审批上线</button></form>{approved&&<p role="status">{approved.message}</p>}</>}
 {current.status==='live'&&<form action={suspend}><input type="hidden" name="id" value={current.id}/><button disabled={suspending} onClick={e=>{if(!window.confirm(`确认下线 ${name} 在分组 ${current.productGroup} 的路由？这个分组的客户会马上不能调用它。如果它没有其他在线路由，模型会一起下架。`))e.preventDefault()}} className="rounded border p-2">下线此路由</button>{suspended&&<p role="status">{suspended.message}</p>}</form>}
 </div>
}
