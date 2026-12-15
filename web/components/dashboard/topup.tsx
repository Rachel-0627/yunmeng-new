'use client'
/** 3C 卡密兑换。 */
import { useActionState } from 'react'
import { redeem } from '@/app/actions/redeem'
export function Topup() {
  const [state, action, pending] = useActionState(redeem, undefined)
  return <form action={action} className="flex flex-wrap items-end gap-3">
    <label className="min-w-[260px] flex-1 text-sm font-medium">卡密
      <input name="code" required autoComplete="off" placeholder="YM-XXXX-XXXX-XXXX-XXXX" className="mt-1.5 block w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-2 font-mono text-sm uppercase outline-none focus:border-[var(--accent)]" />
    </label>
    <button disabled={pending} className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? '兑换中…' : '兑换'}</button>
    {state && <p role="status" className={'w-full text-sm ' + (state.ok ? 'text-[var(--accent)]' : 'text-red-500')}>{state.message}</p>}
  </form>
}
