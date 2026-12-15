import Link from 'next/link'
import { site } from '@/lib/site'
import { signIn } from '@/app/actions/auth'
import { CredentialsForm } from '@/components/auth/credentials-form'

export const metadata = { title: `登录 — ${site.name}` }

export default function Login() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">登录</h1>
      <p className="mt-2 mb-7 text-sm leading-6 text-[var(--muted)]">
        欢迎回来。老站用户可直接用原用户名和密码登录。
      </p>
      <CredentialsForm action={signIn} submitLabel="登录" mode="login" />
      <p className="mt-6 text-sm text-[var(--muted)]">
        还没有账号？{' '}
        <Link href="/register" className="underline underline-offset-2 hover:text-[var(--fg)]">
          注册
        </Link>
      </p>
    </>
  )
}
