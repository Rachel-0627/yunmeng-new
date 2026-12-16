import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { getBalanceMicroCny } from '@/lib/credits'
import { LowBalance } from '@/components/dashboard/low-balance'
import { countActiveKeys, spendSinceMicroCny } from '@/lib/db/queries/usage'
import { formatCny } from '@/lib/money'
import { site } from '@/lib/site'
import { isPlaceholderEmail } from '@/lib/auth/identity'
import { BindEmail } from '@/components/dashboard/bind-email'
import { ChangePassword } from '@/components/dashboard/change-password'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'

export const metadata = { title: `账户概览 — ${site.name}` }

/** 余额来自 credit_ledger 求和 —— 没有余额字段,不会对不上账 */
export default async function Overview() {
  const user = await getCurrentUser()
  if (!user) return null
  const [balance, keyCount, spend7d] = await Promise.all([
    getBalanceMicroCny(user.id),
    countActiveKeys(user.id),
    spendSinceMicroCny(user.id, 7),
  ])

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">账户概览</h1>

      {isPlaceholderEmail(user.email) && (
        <div className="mt-6">
          <BindEmail username={user.username ?? ''} />
        </div>
      )}

      <div className="mt-6">
        <LowBalance balanceMicroCny={balance} spend7dMicroCny={spend7d} />
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-[var(--border)] p-5">
          <div className="text-xs tracking-wide text-[var(--muted)]">账户余额</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums">
            {formatCny(balance)}
          </div>
          <Link
            href="/dashboard/billing"
            className="mt-3 inline-block text-sm text-[var(--accent)] underline underline-offset-2"
          >
            查看充值状态
          </Link>
        </div>
        <div className="rounded-lg border border-[var(--border)] p-5">
          <div className="text-xs tracking-wide text-[var(--muted)]">近 7 日消费</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums">
            {formatCny(spend7d)}
          </div>
          <Link
            href="/dashboard/usage"
            className="mt-3 inline-block text-sm text-[var(--accent)] underline underline-offset-2"
          >
            查看用量
          </Link>
        </div>
        <div className="rounded-lg border border-[var(--border)] p-5">
          <div className="text-xs tracking-wide text-[var(--muted)]">启用的密钥</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums">{keyCount}</div>
          <Link
            href="/dashboard/keys"
            className="mt-3 inline-block text-sm text-[var(--accent)] underline underline-offset-2"
          >
            {keyCount === 0 ? '查看密钥' : '管理密钥'}
          </Link>
        </div>
      </div>

      {!publicGatewayEnabled() && (
        <div className="mt-10 rounded-lg border border-[var(--border)] bg-[var(--card)] p-5">
          <h2 className="text-sm font-semibold">服务状态</h2>
          <p className="mt-2 text-sm leading-6 text-[var(--muted)]">API 暂未开放，开放后即可调用。</p>
        </div>
      )}

      {user.passwordHash && (
        <div className="mt-10">
          <ChangePassword />
        </div>
      )}
    </>
  )
}
