import { hasOpsAccess } from '@/lib/auth/ops'
import { opsTodo, partnerTodo } from '@/lib/db/queries/ops-todo'
import { partnerEnabled } from '@/lib/pricing/tiers'
import { OpsTabs } from '@/components/ops/ops-nav'
const BASE = '/ops-2f8a/partners'
export default async function PartnersLayout({ children }: { children: React.ReactNode }) {
  if (!(await hasOpsAccess())) return null
  return <main className="mx-auto max-w-6xl px-5 py-10">
    <h1 className="text-2xl font-semibold">会员与佣金</h1>
    {!partnerEnabled() && <p className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-[15px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">功能还没开启：用户看不到会员升级和邀请入口，所有人按标准会员价计费，也不产生佣金。</p>}
    <OpsTabs items={[{ href: BASE, label: '待处理', badge: partnerTodo(await opsTodo()) }, { href: BASE + '/members', label: '会员' }, { href: BASE + '/commissions', label: '佣金明细' }, { href: BASE + '/settlements', label: '每月结算' }, { href: BASE + '/refunds', label: '补退记录' }]} />
    {children}
    <p className="mt-10 text-sm text-[var(--muted)]">页面里的时间都是北京时间。</p>
  </main>
}
