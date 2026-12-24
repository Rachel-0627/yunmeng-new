'use client'
import { useActionState } from 'react'
import { reviewPartner } from '@/app/actions/partner'
/** 一行审核按钮。confirmText 有值时先弹窗确认（打款、判定作弊等不可撤销的操作）。 */
export function PartnerReview({ kind, id, yes, no, withNote, confirmText }: { kind: 'application' | 'withdrawal' | 'referral' | 'tier'; id: string; yes?: string; no?: string; withNote?: string; confirmText?: { yes?: string; no?: string } }) {
  const [state, action, pending] = useActionState(reviewPartner, undefined)
  const ask = (m?: string) => (e: React.MouseEvent) => { if (m && !window.confirm(m)) e.preventDefault() }
  return <form action={action} className="flex flex-wrap items-center gap-2">
    <input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} />
    {withNote && <input name="note" maxLength={200} placeholder={withNote} aria-label={withNote} className="w-44 rounded border border-border bg-transparent px-2 py-1.5 text-sm" />}
    {yes && <button name="decision" value="yes" disabled={pending} onClick={ask(confirmText?.yes)} className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60">{yes}</button>}
    {no && <button name="decision" value="no" disabled={pending} onClick={ask(confirmText?.no)} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">{no}</button>}
    {state && <span role="status" className={'w-full text-sm ' + (state.ok ? 'text-accent' : 'text-red-600')}>{state.message}</span>}
  </form>
}
