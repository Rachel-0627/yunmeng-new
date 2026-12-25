'use client'
/** 老站迁来的用户(只有用户名)在个人中心补填邮箱。只对占位邮箱账号显示。 */
import { useActionState } from 'react'
import { bindEmail, type BindEmailState } from '@/app/actions/account'

const input = 'mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-[15px] outline-none focus:border-[var(--accent)]'

export function BindEmail() {
  const [state, action, pending] = useActionState<BindEmailState, FormData>(bindEmail, undefined)
  return (
    <form action={action} className="mt-4">
      {state?.error && <p role="alert" className="mb-3 text-sm text-red-500">{state.error}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium">邮箱<input name="email" type="email" autoComplete="email" required className={input} /></label>
        <label className="text-sm font-medium">当前密码<input name="password" type="password" autoComplete="current-password" required className={input} /></label>
      </div>
      <button type="submit" disabled={pending} className="mt-4 rounded-lg bg-[var(--accent)] px-5 py-2.5 text-[15px] font-medium text-white disabled:opacity-60">{pending ? '保存中…' : '保存邮箱'}</button>
    </form>
  )
}
