'use client'
/** 邀请返佣、代理/渠道申请页的表单。 */
import { useActionState, useState } from 'react'
import { applyPartner, redeemPartner, withdraw, type PartnerState } from '@/app/actions/partner'

const field = 'mt-2 block w-full rounded-lg border border-[var(--border)] bg-transparent px-3.5 py-2.5 text-base outline-none focus:border-[var(--accent)]'
const primary = 'rounded-lg bg-[var(--accent)] px-5 py-2.5 text-base font-medium text-white disabled:opacity-60'
const label = 'block text-[15px] font-medium'
function Result({ state }: { state: PartnerState }) {
  return state ? <p role="status" className={'text-[15px] ' + (state.ok ? 'text-[var(--accent)]' : 'text-red-500')}>{state.message}</p> : null
}

export function CopyBox({ value, label: name }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* 浏览器不允许时，用户可手动选中复制 */ } }
  return <div>
    <div className="text-sm font-medium text-[var(--muted)]">{name}</div>
    <div className="mt-2 flex items-center gap-3">
      <code className="min-w-0 flex-1 select-all break-all rounded-lg bg-[var(--card)] px-3.5 py-2.5 font-mono text-[15px]">{value}</code>
      <button type="button" onClick={copy} className="shrink-0 rounded-lg border border-[var(--border)] px-4 py-2.5 text-[15px] font-medium hover:border-[var(--accent)]">{copied ? '已复制' : '复制'}</button>
    </div>
  </div>
}

export function WithdrawForm({ maxYuan, minYuan }: { maxYuan: string; minYuan: string }) {
  const [state, action, pending] = useActionState(withdraw, undefined)
  return <form action={action} className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-2">
      <label className={label}>提现金额（元）<input name="amount" required inputMode="decimal" placeholder={`${minYuan} 起，最多 ${maxYuan}`} className={field} /></label>
      <label className={label}>收款方式<select name="method" className={field}><option value="alipay">支付宝</option><option value="wechat">微信</option></select></label>
      <label className={label}>收款账号<input name="account" required maxLength={100} autoComplete="off" placeholder="支付宝账号或微信号" className={field} /></label>
      <label className={label}>收款人姓名<input name="payee" required maxLength={50} autoComplete="off" className={field} /></label>
    </div>
    <button disabled={pending} className={primary}>{pending ? '提交中…' : '申请提现'}</button>
    <Result state={state} />
  </form>
}

export function ApplyForm({ allowAgent }: { allowAgent: boolean }) {
  const [state, action, pending] = useActionState(applyPartner, undefined)
  return <form action={action} className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-2">
      <label className={label}>申请类型<select name="tier" className={field}>{allowAgent && <option value="agent">代理</option>}<option value="channel">渠道</option></select></label>
      <label className={label}>微信号或手机号<input name="contact" required maxLength={100} placeholder="审核时联系你" className={field} /></label>
    </div>
    <label className={label}>你的客户或用途<textarea name="detail" required minLength={5} maxLength={500} rows={3} placeholder="例如：主要卖给谁、预计每月用量" className={field} /></label>
    <button disabled={pending} className={primary}>{pending ? '提交中…' : '提交申请'}</button>
    <Result state={state} />
  </form>
}

export function TierCodeForm({ defaultCode = '' }: { defaultCode?: string }) {
  const [state, action, pending] = useActionState(redeemPartner, undefined)
  return <form action={action} className="space-y-4">
    <label className={label}>代理码 / 渠道码<input name="code" required defaultValue={defaultCode} autoComplete="off" placeholder="YM-XXXX-XXXX-XXXX-XXXX" className={field + ' font-mono uppercase'} /></label>
    <button disabled={pending} className={primary}>{pending ? '兑换中…' : '兑换'}</button>
    <Result state={state} />
  </form>
}
