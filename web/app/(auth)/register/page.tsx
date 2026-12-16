import Link from 'next/link'
import { signUp } from '@/app/actions/auth'
import { CredentialsForm } from '@/components/auth/credentials-form'
export const metadata={title:'注册 · 云梦API'}
export default function Register(){return <><h1 className="text-2xl font-semibold">注册开发账号</h1><p className="my-4 text-sm text-muted">当前仅用于独立开发验证，充值及真实调用尚未开放。</p><CredentialsForm action={signUp} submitLabel="注册" passwordHint="至少 8 个字符。"/><p className="mt-6 text-sm text-muted">已有账号？ <Link href="/login" className="underline">登录</Link></p></>}
