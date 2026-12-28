import { hasOpsAccess } from '@/lib/auth/ops'
import { eq, and, count } from 'drizzle-orm'
import { db } from '@/lib/db'
import { models } from '@/lib/db/schema-models'
import { apiKeys } from '@/lib/db/schema'
import { getGroups } from '@/lib/pricing/groups'
import { slotStatuses } from '@/lib/secrets/store'
import { getUpstreams } from '@/lib/upstreams'
import { defaultSlotForGroup } from '@/lib/secrets/slots'
import { GroupForm, type GroupView } from '@/components/ops/group-form'

export const metadata = { title: 'ops · groups', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

export default async function OpsGroups() {
  if (!(await hasOpsAccess())) return null

  const [groups, statuses, ups] = await Promise.all([getGroups(), slotStatuses(), getUpstreams()])
  const upstreamChoices = ups.map((u) => ({ id: u.id, displayName: u.displayName }))
  // key 填没填要显示在分组上 —— 不然用户不知道还差这一步
  const filled = new Set(statuses.filter((s) => s.configured).map((s) => s.slot))

  // 每组挂了多少模型、多少有效 key —— 删除前要看这个
  const views: GroupView[] = await Promise.all(
    groups.filter(g=>g.id!=='unassigned').map(async (g) => {
      const [[m], [k]] = await Promise.all([
        db.select({ n: count() }).from(models).where(eq(models.productGroup, g.id)),
        db
          .select({ n: count() })
          .from(apiKeys)
          .where(and(eq(apiKeys.productGroup, g.id), eq(apiKeys.status, 'active'))),
      ])
      return {
        id: g.id,
        displayName: g.displayName,
        blurb: g.blurb,
        ratio: g.ratio,
        status: g.status,
        protocol: g.protocol,
        secretSlot: g.secretSlot || defaultSlotForGroup(g.id),
        sortOrder: g.sortOrder,
        upstreamId: g.upstreamId,
        keyFilled: filled.has(g.secretSlot || defaultSlotForGroup(g.id)),
        modelCount: m.n,
        keyCount: k.n,
      }
    }),
  )

  return (
    <div className="mx-auto max-w-4xl px-5 py-10">
      <h1 className="text-xl font-semibold">产品分组</h1>
      <p className="mt-2 leading-7 text-[var(--muted)]">
        产品分组只用于路由，模型系列和人民币售价独立配置。
        新建一条就是新开一条产品线 —— 不用改代码。
      </p>

      <div className="mt-8 space-y-5">
        {views.map((v) => (
          <GroupForm key={v.id} view={v} upstreams={upstreamChoices} />
        ))}
      </div>

      <h2 className="mt-12 text-lg font-semibold">新建</h2>
      <div className="mt-4">
        <GroupForm isNew upstreams={upstreamChoices} />
      </div>

      <p className="mt-8 text-sm text-muted">新建的分组先是待验证，路由审批上线后自动变成在售。修改资料不影响在售状态。</p>
    </div>
  )
}
