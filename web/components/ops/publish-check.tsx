'use client'
import { useActionState } from 'react'
import { runPublishCheck,confirmMockPublish } from '@/app/actions/publish'
export function PublishCheck({id,version,model,groups}:{id:string;version:number;model:string;groups:{id:string;name:string}[]}){
 const [state,check,busy]=useActionState(runPublishCheck,undefined)
 const [result,approve,approving]=useActionState(confirmMockPublish,undefined)
 return <details className="mt-4 border-t pt-3"><summary className="cursor-pointer">渠道与成本预检（模拟环境）</summary>
 <form action={check} className="grid gap-2 sm:grid-cols-3 mt-3">
 <input type="hidden" name="id" value={id}/><input type="hidden" name="version" value={version}/>
 <label className="text-xs">产品分组<select name="productGroup" required defaultValue="" className="block w-full border rounded p-1"><option value="">请选择</option>{groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
 <label className="text-xs">上游分组<input name="upstreamGroup" required className="block w-full border rounded p-1"/></label>
 <label className="text-xs">上游模型 ID<input name="upstreamModel" defaultValue={model} required className="block w-full border rounded p-1"/></label>
 <label className="text-xs">渠道 ID<input name="channelId" type="number" min={1} required className="block w-full border rounded p-1"/></label>
 {([['input','输入成本'],['output','输出成本'],['cacheRead','缓存读成本'],['cacheWrite','缓存写成本']] as const).map(([k,label])=><label key={k} className="text-xs">{label}（元 / 百万 Token）<input name={k} required={k==='input'||k==='output'} inputMode="decimal" className="block w-full border rounded p-1"/></label>)}
 <label className="text-xs sm:col-span-2">成本来源说明（模拟数据）<input name="evidence" required minLength={5} maxLength={500} className="block w-full border rounded p-1"/></label>
 <button disabled={busy||version<1} className="border rounded p-1">执行预检</button>
 </form>
 {state&&<p role="status" className="text-sm">{state.message}{state.worstMargin!=null?' 最低毛利 '+state.worstMargin.toFixed(2)+'%':''}{state.targetMet===false?'（未达到约 45.45% 目标）':''}</p>}
 {state?.ok&&state.checkId&&<form action={approve}><input type="hidden" name="checkId" value={state.checkId}/><button disabled={approving} className="border rounded p-1 mt-2">确认模拟审批</button></form>}
 {result&&<p role="status" className="text-sm">{result.message}</p>}
 </details>
}
