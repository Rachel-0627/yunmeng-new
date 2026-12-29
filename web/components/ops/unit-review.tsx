'use client'
/** 按张、按秒扣款的人工核对：填实际数量结算，填 0 全额退款。 */
import { useActionState } from 'react'
import { resolveUnitReview } from '@/app/actions/units'
export function UnitReview({ requestId, units, unit }: { requestId: string; units: number; unit: string }) {
  const [state, act, pending] = useActionState(resolveUnitReview, undefined)
  return <form action={act} className="flex flex-wrap items-center gap-2 text-sm">
    <input type="hidden" name="requestId" value={requestId} />
    <label>实际生成 <input name="units" type="number" min={0} max={units} defaultValue={units} className="w-24 rounded border p-1.5" /> {unit}</label>
    <button disabled={pending} className="rounded border px-3 py-1.5">按此数量结算（0 = 退款）</button>
    {state && <span role="status" className={state.ok ? 'text-green-700' : 'text-red-700'}>{state.message}</span>}
  </form>
}
