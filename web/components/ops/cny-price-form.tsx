'use client'
import { useActionState } from 'react'
import { saveDraftPrice } from '@/app/actions/cny-pricing'
import type { CnyPrices } from '@/lib/pricing/cny'
export function CnyPriceForm({ id, version, prices, maxPromptTokens }: { id: string; version: number; prices: CnyPrices | null; maxPromptTokens: number | null }) {
  const [state, action, pending] = useActionState(saveDraftPrice, undefined)
  return <form action={action} className="grid gap-2 sm:grid-cols-3">
    <input type="hidden" name="id" value={id}/><input type="hidden" name="version" value={version}/>
    {([['input','输入'],['output','输出'],['cacheRead','缓存读取'],['cacheWrite','缓存写入']] as const).map(([k,label]) => <label key={k} className="text-xs">{label}<input className="block w-full rounded border p-1" name={k} defaultValue={prices?.[k] ?? ''} required={k === 'input' || k === 'output'} placeholder="空=不支持" inputMode="decimal"/></label>)}
    <label className="text-xs">已确认计价输入上限<input className="block w-full rounded border p-1" name="maxPromptTokens" defaultValue={maxPromptTokens ?? ''} type="number" min={1}/></label>
    <button disabled={pending} className="rounded border p-1 text-sm">保存草稿</button>
    {state && <p className="col-span-full text-xs" role="status">{state.message}</p>}
  </form>
}
