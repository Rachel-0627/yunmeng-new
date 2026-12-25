'use client'
/** 个人中心：修改密码（要输入当前密码）。后台重置后的临时密码也在这里改掉。 */
import Link from 'next/link'
import { useActionState } from 'react'
import { changePassword, type PasswordState } from '@/app/actions/password'

const input = 'mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-[15px] outline-none focus:border-[var(--accent)]'

export function ChangePassword() {
  const [state, action, pending] = useActionState<PasswordState, FormData>(changePassword, undefined)
  if (state?.ok) return <p role="status" className="mt-4 text-[15px] text-[var(--accent)]">密码已修改，其他设备已全部退出。下次登录请用新密码。</p>
  return (
    <form action={action} className="mt-4">
      {state?.error && <p role="alert" className="mb-3 text-sm text-red-500">{state.error}</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="text-sm font-medium">当前密码<input name="current" type="password" autoComplete="current-password" required className={input} /></label>
        <label className="text-sm font-medium">新密码（至少 8 位）<input name="next" type="password" autoComplete="new-password" minLength={8} required className={input} /></label>
        <label className="text-sm font-medium">再输一次新密码<input name="confirm" type="password" autoComplete="new-password" minLength={8} required className={input} /></label>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
        <button type="submit" disabled={pending} className="rounded-lg bg-[var(--accent)] px-5 py-2.5 text-[15px] font-medium text-white disabled:opacity-60">{pending ? '保存中…' : '保存新密码'}</button>
        <Link href="/forgot-password" className="text-sm font-medium text-[var(--accent)] hover:underline hover:underline-offset-4">忘记当前密码？</Link>
      </div>
      <p className="mt-3 text-sm text-[var(--muted)]">保存后，其他设备上的登录会全部退出。API 密钥不受影响。</p>
    </form>
  )
}
