'use client'
/** 用户中心：修改密码（要输入当前密码）。后台重置后的临时密码也在这里改掉。 */
import { useActionState } from 'react'
import { changePassword, type PasswordState } from '@/app/actions/password'

const input = 'mt-1.5 w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-2 text-sm outline-none focus:border-[var(--accent)]'

export function ChangePassword() {
  const [state, action, pending] = useActionState<PasswordState, FormData>(changePassword, undefined)
  if (state?.ok) return <p className="rounded-lg border border-[var(--border)] p-5 text-sm">密码已修改，下次登录请用新密码。</p>
  return (
    <form action={action} className="rounded-lg border border-[var(--border)] p-5">
      <div className="text-sm font-medium">修改密码</div>
      <p className="mt-1 text-xs text-[var(--muted)]">如果你用的是客服给的临时密码，请在这里改成自己的密码。</p>
      {state?.error && <p role="alert" className="mt-3 text-sm text-red-500">{state.error}</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
        <label className="text-xs">当前密码<input name="current" type="password" autoComplete="current-password" required className={input} /></label>
        <label className="text-xs">新密码（至少 8 位）<input name="next" type="password" autoComplete="new-password" minLength={8} required className={input} /></label>
        <label className="text-xs">再输一次新密码<input name="confirm" type="password" autoComplete="new-password" minLength={8} required className={input} /></label>
        <button type="submit" disabled={pending} className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? '保存中…' : '保存'}</button>
      </div>
    </form>
  )
}
