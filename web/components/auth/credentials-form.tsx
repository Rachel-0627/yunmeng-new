'use client'
/** 注册/登录共用的表单。登录框填邮箱或老站用户名(mode=login),注册只能填邮箱。 */
import Link from 'next/link'
import { useActionState } from 'react'
import type { FormState } from '@/app/actions/auth'

type Action = (prev: FormState, data: FormData) => Promise<FormState>

export function CredentialsForm({
  action,
  submitLabel,
  passwordHint,
  mode = 'register',
  invite,
}: {
  action: Action
  submitLabel: string
  passwordHint?: string
  mode?: 'login' | 'register'
  /** 传入时显示邀请码；code 来自邀请链接，有值时不可改 */
  invite?: { code: string }
}) {
  const login = mode === 'login'
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, undefined)

  return (
    <form action={formAction} className="space-y-5">
      {state?.error && (
        <p
          role="alert"
          className="rounded-md border border-red-500/30 bg-red-500/[0.06] px-3 py-2.5 text-sm text-red-500"
        >
          {state.error}
        </p>
      )}

      <div>
        <label htmlFor="email" className="block text-[15px] font-medium">
          {login ? '邮箱或用户名' : '邮箱'}
        </label>
        <input
          id="email"
          name={login ? 'identifier' : 'email'}
          type={login ? 'text' : 'email'}
          autoComplete={login ? 'username' : 'email'}
          required
          className="mt-2 w-full rounded-lg border border-[var(--border)] bg-transparent px-3.5 py-2.5 text-[15px] outline-none focus:border-[var(--accent)]"
        />
        {state?.fieldErrors?.email && (
          <p className="mt-1.5 text-sm text-red-500">{state.fieldErrors.email[0]}</p>
        )}
      </div>

      <div>
        <div className="flex items-baseline justify-between gap-4 text-[15px] font-medium">
          <label htmlFor="password">密码</label>
          {login && <Link href="/forgot-password" className="text-[var(--accent)] hover:underline hover:underline-offset-4">忘记密码？</Link>}
        </div>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="mt-2 w-full rounded-lg border border-[var(--border)] bg-transparent px-3.5 py-2.5 text-[15px] outline-none focus:border-[var(--accent)]"
        />
        {state?.fieldErrors?.password ? (
          <p className="mt-1.5 text-sm text-red-500">{state.fieldErrors.password[0]}</p>
        ) : passwordHint ? (
          <p className="mt-1.5 text-sm text-[var(--muted)]">{passwordHint}</p>
        ) : null}
      </div>

      {invite && (
        <div>
          <label htmlFor="invite" className="block text-[15px] font-medium">
            邀请码{!invite.code && <span className="font-normal text-[var(--muted)]">（选填）</span>}
          </label>
          <input
            id="invite"
            name="invite"
            defaultValue={invite.code}
            readOnly={!!invite.code}
            autoComplete="off"
            className="mt-2 w-full rounded-lg border border-[var(--border)] bg-transparent px-3.5 py-2.5 font-mono text-[15px] uppercase outline-none read-only:bg-[var(--card)] read-only:text-[var(--muted)] focus:border-[var(--accent)]"
          />
          {state?.fieldErrors?.invite && <p className="mt-1.5 text-sm text-red-500">{state.fieldErrors.invite[0]}</p>}
        </div>
      )}

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-lg bg-[var(--accent)] px-4 py-3 text-[15px] font-medium text-white disabled:opacity-60"
      >
        {pending ? '请稍候…' : submitLabel}
      </button>
    </form>
  )
}
