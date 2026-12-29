'use client'
import { useActionState } from 'react'
import { saveDraftPrice } from '@/app/actions/cny-pricing'
import type { CnyPrices } from '@/lib/pricing/cny'
/** 去掉小数末尾多余的 0，数值不变 */
const trim = (v?: string | null) => !v ? '' : v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v
export function CnyPriceForm({ id, version, prices, maxPromptTokens }: { id: string; version: number; prices: CnyPrices | null; maxPromptTokens: number | null }) {
  const [state, action, pending] = useActionState(saveDraftPrice, undefined)
  return <form action={action} className="grid gap-3 sm:grid-cols-2">
    <input type="hidden" name="id" value={id}/><input type="hidden" name="version" value={version}/>
    {([['input','输入'],['output','输出'],['cacheRead','缓存读取'],['cacheWrite','缓存写入']] as const).map(([k,label]) => <label key={k} className="text-sm">{label}<input className="block w-full rounded border p-2" name={k} defaultValue={trim(prices?.[k])} required={k === 'input' || k === 'output'} placeholder="留空表示不支持" inputMode="decimal"/></label>)}
    <label className="text-sm">单次输入上限（Token）<input className="block w-full rounded border p-2" name="maxPromptTokens" defaultValue={maxPromptTokens ?? ''} type="number" min={1}/></label>
    <button disabled={pending} className="self-end rounded border p-2">{pending?'保存中…':'保存草稿'}</button>
    {state && <p className={'col-span-full text-sm '+(state.ok?'text-green-700':'text-red-700')} role="status">{state.message}</p>}
  </form>
}
