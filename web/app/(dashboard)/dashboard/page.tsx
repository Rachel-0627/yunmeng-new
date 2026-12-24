import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { availableMicroCny } from '@/lib/gateway/key-info'
import { LowBalance } from '@/components/dashboard/low-balance'
import { RequestNotice } from '@/components/dashboard/request-notice'
import { countActiveKeys, spendSinceMicroCny } from '@/lib/db/queries/usage'
import { formatCny } from '@/lib/money'
import { site } from '@/lib/site'
import { isPlaceholderEmail } from '@/lib/auth/identity'
import { BindEmail } from '@/components/dashboard/bind-email'
import { ChangePassword } from '@/components/dashboard/change-password'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'
import { PageHeader, card, panel, statLabel, statValue } from '@/components/dashboard/ui'

export const metadata = { title: `账户概览 — ${site.name}` }

/** 可用余额 = 流水求和 − 冻结（进行中或待核对的请求），与 CC Switch、调用检查同一口径 */
export default async function Overview() {
  const user = await getCurrentUser()
  if (!user) return null
  const [money, keyCount, spend7d] = await Promise.all([
    availableMicroCny(user.id),
    countActiveKeys(user.id),
    spendSinceMicroCny(user.id, 7),
  ])

  const stats = [
    { label: '可用余额', value: formatCny(money.available), extra: money.held > 0 ? `总余额 ${formatCny(money.balance)}，冻结 ${formatCny(money.held)}` : '', href: '/dashboard/billing', link: '查看充值状态' },
    { label: '近 7 日消费', value: formatCny(spend7d), extra: '', href: '/dashboard/usage', link: '查看用量' },
    { label: '启用的密钥', value: String(keyCount), extra: '', href: '/dashboard/keys', link: keyCount === 0 ? '查看密钥' : '管理密钥' },
  ]

  return (
    <>
      <PageHeader title="账户概览" desc="余额、消费和密钥都在这里一目了然。" />

      {isPlaceholderEmail(user.email) && (
        <div className="mt-8">
          <BindEmail username={user.username ?? ''} />
        </div>
      )}

      <div className="mt-8">
        <LowBalance balanceMicroCny={money.balance} heldMicroCny={money.held} spend7dMicroCny={spend7d} />
        <RequestNotice userId={user.id} />
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        {stats.map((s) => (
          <div key={s.label} className={card}>
            <div className={statLabel}>{s.label}</div>
            <div className={statValue}>{s.value}</div>
            {s.extra && <p className="mt-1 text-sm text-[var(--muted)]">{s.extra}</p>}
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

      {user.passwordHash && (
        <div className="mt-10">
          <ChangePassword />
        </div>
      )}
    </>
  )
}
