import Link from 'next/link'
import { signUp } from '@/app/actions/auth'
import { CredentialsForm } from '@/components/auth/credentials-form'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'
export const dynamic='force-dynamic'
export const metadata={title:'注册 · 云梦API'}
export default function Register(){return <><h1 className="text-2xl font-semibold">注册账号</h1><p className="my-4 text-sm text-muted">{publicGatewayEnabled()?'注册后用卡密充值，即可创建密钥调用模型。':'API 暂未开放，注册后可先查看价格与管理密钥。'}</p><CredentialsForm action={signUp} submitLabel="注册" passwordHint="至少 8 个字符。"/><p className="mt-6 text-sm text-muted">已有账号？ <Link href="/login" className="underline">登录</Link></p></>}
