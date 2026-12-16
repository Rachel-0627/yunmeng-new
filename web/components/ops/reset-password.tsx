'use client'
/** 后台用户详情：生成临时密码。只显示一次，请转告用户登录后在「账户概览 → 修改密码」里改掉。 */
import { useActionState } from 'react'
import { resetUserPassword, type PasswordState } from '@/app/actions/password'

export function ResetPassword({ userId }: { userId: string }) {
  const [state, action, pending] = useActionState<PasswordState, FormData>(resetUserPassword, undefined)
  return (
    <form action={action} onSubmit={e => { if (!confirm('确定要重置这个用户的密码吗？他原来的密码会立即失效。')) e.preventDefault() }} className="rounded-lg border border-[var(--border)] p-4 text-sm">
      <input type="hidden" name="userId" value={userId} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className="rounded-md border border-[var(--border)] px-3 py-1.5 disabled:opacity-60">{pending ? '生成中…' : '重置密码'}</button>
        <span className="text-xs text-[var(--muted)]">用户忘记密码时用：生成一个临时密码，转告用户登录后自己修改。</span>
      </div>
      {state?.error && <p role="alert" className="mt-2 text-red-500">{state.error}</p>}
      {state?.tempPassword && (
        <p className="mt-2">{state.message}：<code className="select-all rounded bg-[var(--card)] px-2 py-1 font-mono text-base">{state.tempPassword}</code><span className="ml-2 text-xs text-[var(--muted)]">只显示这一次</span></p>
      )}
    </form>
  )
}
