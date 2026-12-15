'use client'
import { useActionState,useState } from 'react'
import { reviewRequest } from '@/app/actions/reviews'
export function ReviewForm({id,status,ready,kind='token',maxUnits}:{id:string;status:string;ready:boolean;kind?:'unit'|'token';maxUnits?:number}){
 const [state,action,busy]=useActionState(reviewRequest,undefined)
 const [decision,setDecision]=useState(status==='pending'?'promote':'settle')
 return <form action={action} className="space-y-2"><input type="hidden" name="requestId" value={id}/><input type="hidden" name="kind" value={kind}/>
 {status==='pending'?<input type="hidden" name="decision" value="promote"/>:<><select aria-label="裁决方式" name="decision" value={decision} onChange={e=>setDecision(e.target.value)} className="rounded border p-2"><option value="settle">按证据结算</option><option value="release">已确认零用量，释放</option></select><label className="block text-sm">外部对账凭证编号（不填密钥）<input name="evidence" required minLength={8} maxLength={160} className="block w-full border rounded p-2"/></label>{decision==='settle'&&kind==='unit'&&<label className="block text-sm">实际生成单位<input name="units" type="number" min={1} max={maxUnits} step={1} required className="block w-full border rounded p-1"/></label>}{decision==='settle'&&kind==='token'&&<div className="grid grid-cols-2 gap-2">{[['input','普通输入'],['output','输出'],['cacheRead','缓存读取'],['cacheWrite','缓存写入']].map(([k,v])=><label key={k} className="text-sm">{v}<input type="number" min={0} max={10000000} step={1} name={k} required className="block w-full border rounded p-1"/></label>)}</div>}</>}
 <label className="block text-sm"><input type="checkbox" name="confirmed" value="yes" required/> {status==='pending'?'确认仅转待对账，不释放余额':'确认已人工核对上游证据及实际用量'}</label>
 <button disabled={busy||!ready} className="rounded border p-2 disabled:opacity-50">{status==='pending'?'转入待对账':'提交不可重复裁决'}</button>
 {!ready&&<p className="text-xs">等待期未满，请稍后刷新。</p>}{state&&<p role="status">{state.message}</p>}
 </form>
}
