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
import { PageHeader, card, panel, statLabel, statValue } from '@/components/dashboard/ui'
import { UsageSection } from '@/components/dashboard/usage-section'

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

  const stats = [
    { label: '账户余额', value: formatCny(balance), href: '/dashboard/billing', link: '查看充值状态' },
    { label: '近 7 日消费', value: formatCny(spend7d), href: '#usage', link: '查看用量明细' },
    { label: '启用的密钥', value: String(keyCount), href: '/dashboard/keys', link: keyCount === 0 ? '查看密钥' : '管理密钥' },
  ]

  return (
    <>
      <PageHeader title="账户概览" desc="余额、消费、密钥和用量都在这里一目了然。" />

      {isPlaceholderEmail(user.email) && (
        <div className="mt-8">
          <BindEmail username={user.username ?? ''} />
        </div>
      )}

      <div className="mt-8">
        <LowBalance balanceMicroCny={balance} spend7dMicroCny={spend7d} />
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        {stats.map((s) => (
          <div key={s.label} className={card}>
            <div className={statLabel}>{s.label}</div>
            <div className={statValue}>{s.value}</div>
            <Link
              href={s.href}
              className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-[var(--accent)] hover:underline hover:underline-offset-4"
            >
              {s.link}
              <span aria-hidden>→</span>
            </Link>
          </div>
        ))}
      </div>

      {!publicGatewayEnabled() && (
        <div className={`mt-10 ${panel}`}>
          <h2 className="flex items-center gap-2.5 text-lg font-semibold">
            <span aria-hidden className="inline-block h-2 w-2 rounded-full bg-amber-500" />
            服务状态
          </h2>
          <p className="mt-2.5 text-base leading-7 text-[var(--muted)]">API 暂未开放，开放后即可调用。</p>
        </div>
      )}

      <UsageSection userId={user.id} />

      {user.passwordHash && (
        <div className="mt-12">
          <ChangePassword />
        </div>
      )}
    </>
  )
}
