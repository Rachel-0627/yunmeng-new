'use client'
/** 老站迁来的用户(只有用户名)在概览页补填邮箱。只对占位邮箱账号显示。 */
import { useActionState } from 'react'
import { bindEmail, type BindEmailState } from '@/app/actions/account'

const input = 'mt-1.5 w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-2 text-sm outline-none focus:border-[var(--accent)]'

export function BindEmail({ username }: { username: string }) {
  const [state, action, pending] = useActionState<BindEmailState, FormData>(bindEmail, undefined)
  if (state?.ok) return <p className="rounded-lg border border-[var(--border)] p-5 text-sm">邮箱已保存，以后用邮箱或用户名都能登录。</p>
  return (
    <form action={action} className="rounded-lg border border-[var(--border)] p-5">
      <div className="text-sm font-medium">补填邮箱</div>
      <p className="mt-1 text-xs text-[var(--muted)]">你是老站迁来的用户（用户名 {username}），补填邮箱后也可以用邮箱登录。</p>
      {state?.error && <p role="alert" className="mt-3 text-sm text-red-500">{state.error}</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="text-xs">邮箱<input name="email" type="email" autoComplete="email" required className={input} /></label>
        <label className="text-xs">当前密码<input name="password" type="password" autoComplete="current-password" required className={input} /></label>
        <button type="submit" disabled={pending} className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? '保存中…' : '保存'}</button>
      </div>
    </form>
  )
}
