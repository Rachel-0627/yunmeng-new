'use client'
import { useActionState } from 'react'
import { reviewPartner } from '@/app/actions/partner'
import { MEMBER_LABEL, type Tier } from '@/lib/pricing/tiers'
// 单个按钮用普通样式，主色只留给审核里的通过
const plain = 'whitespace-nowrap rounded-lg border border-[var(--border)] px-3.5 py-2 text-[15px] font-medium hover:border-[var(--accent)] disabled:opacity-60'
/** 一行处理按钮。confirmText 有值时先弹窗确认；warn 写在按钮下面，说明不能撤销的后果。 */
export function PartnerReview({ kind, id, yes, no, danger, withNote, warn, confirmText }: { kind: 'application' | 'withdrawal' | 'referral' | 'pause'; id: string; yes?: string; no?: string; danger?: boolean; withNote?: string; warn?: string; confirmText?: { yes?: string; no?: string } }) {
  const [state, action, pending] = useActionState(reviewPartner, undefined)
  const ask = (m?: string) => (e: React.MouseEvent) => { if (m && !window.confirm(m)) e.preventDefault() }
  return <form action={action}>
    <input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} />
    {withNote && <input name="note" maxLength={200} placeholder={withNote} aria-label={withNote} className="mb-2 block w-full min-w-44 rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-[15px]" />}
    <div className="flex flex-wrap gap-2">
      {yes && <button name="decision" value="yes" disabled={pending} onClick={ask(confirmText?.yes)} className={no ? 'whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 py-2 text-[15px] font-medium text-white disabled:opacity-60 dark:text-black' : plain}>{yes}</button>}
      {no && <button name="decision" value="no" disabled={pending} onClick={ask(confirmText?.no)} className={danger ? 'whitespace-nowrap rounded-lg border border-red-300 px-3.5 py-2 text-[15px] font-medium text-red-600 hover:border-red-500 disabled:opacity-60' : plain}>{no}</button>}
    </div>
    {warn && <p className="mt-1.5 text-sm text-amber-800 dark:text-amber-300">{warn}</p>}
    {state && <p role="status" className={'mt-1.5 text-sm ' + (state.ok ? 'text-[var(--accent)]' : 'text-red-600')}>{state.message}</p>}
  </form>
}
/** 直接改会员等级，不用对方申请。每个按钮都先弹窗说明后果。 */
export function TierButtons({ id, tier, invited }: { id: string; tier: string; /** 是别人邀请来的 */ invited: boolean }) {
  const [state, action, pending] = useActionState(reviewPartner, undefined)
  const effect: Record<Tier, string> = {
    standard: '改回后，对方之后的调用马上按标准会员价收费。确认？',
    agent: '设为高级会员后，对方之后的调用马上按高级会员价收费，自己邀请好友的佣金比例也按高级会员算' + (invited ? '；邀请人不再从这个人身上拿到新佣金' : '') + '。确认？',
    channel: '设为企业合作后，对方之后的调用马上按企业合作价收费' + (invited ? '，邀请人不再从这个人身上拿到新佣金' : '') + '，也不再参加邀请返佣。确认？',
  }
  return <form action={action}>
    <input type="hidden" name="kind" value="tier" /><input type="hidden" name="id" value={id} />
    <div className="flex flex-wrap gap-2">{(['agent', 'channel', 'standard'] as const).filter(t => t !== tier).map(t => <button key={t} name="decision" value={t} disabled={pending} onClick={e => { if (!window.confirm(effect[t])) e.preventDefault() }} className={plain}>{t === 'standard' ? '改回' : '设为'}{MEMBER_LABEL[t]}</button>)}</div>
    {state && <p role="status" className={'mt-1.5 text-sm ' + (state.ok ? 'text-[var(--accent)]' : 'text-red-600')}>{state.message}</p>}
  </form>
}
