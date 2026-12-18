import Link from 'next/link'
import { site } from '@/lib/site'
import { signIn } from '@/app/actions/auth'
import { CredentialsForm } from '@/components/auth/credentials-form'

export const metadata = { title: `登录 — ${site.name}` }

export default function Login() {
  return (
    <>
      <h1 className="text-[26px] font-semibold tracking-tight">登录</h1>
      <p className="mt-2 mb-7 text-[15px] leading-6 text-[var(--muted)]">
        欢迎回来。老站用户可直接用原用户名和密码登录。
      </p>
      <CredentialsForm action={signIn} submitLabel="登录" mode="login" />
      <div className="mt-7 border-t border-[var(--border)] pt-6 text-center">
        <p className="text-[15px] text-[var(--muted)]">还没有账号？</p>
        <Link
          href="/register"
          className="mt-3 block w-full rounded-lg border border-[var(--border)] px-4 py-2.5 text-[15px] font-medium transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          注册新账号
        </Link>
      </div>
    </>
  )
}
