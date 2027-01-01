import Link from 'next/link'
import { signUp } from '@/app/actions/auth'
import { CredentialsForm } from '@/components/auth/credentials-form'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'
export const dynamic = 'force-dynamic'
export const metadata = { title: '注册 · 云梦API' }
export default function Register() {
  return (
    <>
      <h1 className="text-[26px] font-semibold tracking-tight">注册账号</h1>
      <p className="mt-2 mb-7 text-[15px] leading-6 text-[var(--muted)]">
        {publicGatewayEnabled() ? '注册后用卡密充值，即可创建密钥调用模型。' : 'API 暂未开放，注册后可先查看价格与管理密钥。'}
      </p>
      <CredentialsForm action={signUp} submitLabel="注册" passwordHint="至少 8 个字符。" />
      <p className="mt-6 text-center text-[15px] text-[var(--muted)]">
        已有账号？{' '}
        <Link href="/login" className="font-medium text-[var(--accent)] hover:underline hover:underline-offset-4">
          直接登录
        </Link>
      </p>
    </>
  )
}
