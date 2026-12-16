'use client'
/** 3C 卡密兑换。shopUrl 有值时显示「去购买卡密」按钮（地址来自环境变量 YUNMENG_CARD_SHOP_URL）。 */
import { useActionState } from 'react'
import { redeem } from '@/app/actions/redeem'
export function Topup({ shopUrl }: { shopUrl?: string | null }) {
  const [state, action, pending] = useActionState(redeem, undefined)
  return <form action={action} className="flex flex-wrap items-end gap-3">
    <label className="min-w-[260px] flex-1 text-[15px] font-medium">卡密
      <input name="code" required autoComplete="off" placeholder="YM-XXXX-XXXX-XXXX-XXXX" className="mt-2 block w-full rounded-lg border border-[var(--border)] bg-transparent px-3.5 py-2.5 font-mono text-base uppercase outline-none focus:border-[var(--accent)]" />
    </label>
    <button disabled={pending} className="rounded-lg bg-[var(--accent)] px-5 py-2.5 text-base font-medium text-white disabled:opacity-60">{pending ? '兑换中…' : '兑换'}</button>
    {shopUrl && <a href={shopUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-[var(--border)] px-5 py-2.5 text-base font-medium hover:border-[var(--accent)]">去购买卡密 ↗</a>}
    {state && <p role="status" className={'w-full text-[15px] ' + (state.ok ? 'text-[var(--accent)]' : 'text-red-500')}>{state.message}</p>}
  </form>
}
