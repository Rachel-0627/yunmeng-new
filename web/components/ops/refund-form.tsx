'use client'
import { useActionState } from 'react'
import { refundCharge } from '@/app/actions/partner'
import { formatCny } from '@/lib/money'
const field = 'mt-2 block w-full rounded-lg border border-[var(--border)] bg-transparent px-3.5 py-2.5 text-base outline-none focus:border-[var(--accent)]'
const primary = 'rounded-lg bg-[var(--accent)] px-4 py-2.5 text-[15px] font-medium text-white disabled:opacity-60 dark:text-black'
const month = (p: string) => Number(p.slice(5)) + ' 月'
/** 补退：填金额和原因 → 看清楚会发生什么 → 确认。第一步不改任何数据。 */
export function RefundForm({ requestId, label, left }: { requestId: string; label: string; left: number }) {
  const [state, action, pending] = useActionState(refundCharge, undefined)
  const p = state?.preview, yuan = (n: number) => String(n / 1_000_000)
  if (state?.done) return <p role="status" className="mt-6 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/5 p-5 text-[15px] font-medium">{state.message}</p>
  if (left <= 0) return <p className="mt-5 text-[15px]">这笔消费已经全部退过了，见下面的记录。</p>
  return <div className="mt-6 grid gap-6 rounded-xl border border-[var(--border)] p-5 lg:grid-cols-2">
    <form action={action} key={p ? 'fixed' : 'edit'}>
      <h2 className="text-lg font-semibold">新建补退</h2>
      <input type="hidden" name="requestId" value={requestId} />
      <p className="mt-4 text-[15px] font-medium">退哪一笔消费</p><p className="mt-2 rounded-lg bg-[var(--card)] px-3.5 py-2.5 text-[15px]">{label}</p>
      <label className="mt-4 block text-[15px] font-medium">退多少元（最多 {yuan(left)}）<input name="amount" inputMode="decimal" required readOnly={!!p} defaultValue={p ? yuan(p.amountMicroCny) : yuan(left)} className={field} /></label>
      <label className="mt-4 block text-[15px] font-medium">为什么退<input name="reason" required maxLength={200} readOnly={!!p} defaultValue={state?.reason ?? ''} placeholder="例如：视频损坏，客户打不开" className={field} /></label>
      <p className="mt-2 text-sm text-[var(--muted)]">原因只有后台能看到。只退一部分时，佣金按同样比例收回。</p>
      {!p && <button disabled={pending} className={primary + ' mt-4'}>{pending ? '计算中…' : '下一步：看会发生什么'}</button>}
      {state && !state.ok && <p role="alert" className="mt-3 text-[15px] text-red-600">{state.message}</p>}
    </form>
    <div className="rounded-lg bg-[var(--card)] p-5">
      <h3 className="font-semibold">确认后会发生什么</h3>
      {!p ? <p className="mt-3 text-[15px] text-[var(--muted)]">填好左边再点「下一步」，这里会列出客户、邀请人和金额的变化。</p> : <>
        <ol className="mt-4 space-y-4 text-[15px]">{[
          ['客户收到退款', <>{p.customer} 的余额增加 <strong>{formatCny(p.amountMicroCny)}</strong></>],
          ['收回邀请人的佣金', p.mode === 'none' ? (p.inviter ? <>这笔没有产生佣金，{p.inviter} 不受影响</> : '这位客户没有邀请人，不涉及佣金') : <>{p.inviter} 的佣金收回 <strong>{formatCny(p.clawbackMicroCny)}</strong></>],
          ...(p.mode === 'none' ? [] : [['从哪里扣', p.mode === 'direct' ? <>这笔还没结算，直接从 {month(p.period!)}佣金里去掉。对方没发的佣金：{formatCny(p.pendingMicroCny)} 变成 <strong>{formatCny(p.pendingMicroCny - p.clawbackMicroCny)}</strong></> : <>{month(p.period!)}的佣金已经发放，从对方下一次结算里扣。不够扣就留到再下一次，不动对方自己充值的钱</>]]),
        ].map(([t, d], i) => <li key={i} className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/10 text-sm font-semibold text-[var(--accent)]">{i + 1}</span><div><div className="font-medium">{t}</div><p className="mt-0.5">{d}</p></div></li>)}</ol>
        <p className="mt-5 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-[15px] text-red-700 dark:bg-red-500/10 dark:text-red-300"><strong>确认后不能撤销。</strong>请核对客户、金额和原因。</p>
        <form action={action} className="mt-4 flex gap-3">
          <input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="amount" value={yuan(p.amountMicroCny)} /><input type="hidden" name="refunded" value={p.refundedMicroCny} /><input type="hidden" name="reason" value={state!.reason} />
          <button name="step" value="confirm" disabled={pending} className={primary}>{pending ? '处理中…' : '确认退 ' + formatCny(p.amountMicroCny)}</button>
          <button name="step" value="cancel" disabled={pending} className="rounded-lg border border-[var(--border)] px-4 py-2.5 text-[15px] font-medium">取消</button>
        </form></>}
    </div>
  </div>
}
