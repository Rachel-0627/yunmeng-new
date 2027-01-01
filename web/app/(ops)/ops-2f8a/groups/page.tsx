import { hasOpsAccess } from '@/lib/auth/ops'
import { count } from 'drizzle-orm'
import { db } from '@/lib/db'
import { models } from '@/lib/db/schema-models'
import { getGroups } from '@/lib/pricing/groups'
import { getUpstreams } from '@/lib/upstreams'
import { defaultSlotForGroup } from '@/lib/secrets/slots'
import { groupStats } from '@/lib/db/queries/ops-lines'
import Link from 'next/link'
import { DrawerButton } from '@/components/ops/drawer'
import { GroupForm } from '@/components/ops/group-form'
import { PageHead, State, Table, button, num, page, small, td, tr } from '@/components/ops/ui'

export const metadata = { title: '产品分组' }
export const dynamic = 'force-dynamic'

export default async function OpsGroups() {
  if (!(await hasOpsAccess())) return null
  const [groups, ups, stats, imported] = await Promise.all([
    getGroups(), getUpstreams(), groupStats(),
    db.select({ group: models.productGroup, n: count() }).from(models).groupBy(models.productGroup),
  ])
  const views = groups.filter(g => g.id !== 'unassigned').map(g => ({
    id: g.id, displayName: g.displayName, blurb: g.blurb, status: g.status, protocol: g.protocol, sortOrder: g.sortOrder, upstreamId: g.upstreamId,
    secretSlot: g.secretSlot || defaultSlotForGroup(g.id), stats: stats(g.id), imported: imported.find(m => m.group === g.id)?.n ?? 0,
  }))
  const upstreams = ups.map(u => ({ id: u.id, displayName: u.displayName }))
  return <main className={page}>
    <PageHead title="产品分组">客户建密钥时选一个分组，只能用这个分组里的模型。哪些模型在哪个分组，在「路由绑定」页配置；售价在「模型售价」页改。</PageHead>
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3"><p className="text-[15px] text-[var(--muted)]">共 {views.length} 个分组，{views.filter(v => v.status === 'live').length} 个在售</p><DrawerButton label="新建分组" title="新建分组" className={button}><GroupForm isNew upstreams={upstreams} /></DrawerButton></div>
    <Table head={['分组', '状态', '接口格式', '>能用的模型', '>没在用的路由', '>有效密钥', '>客户', '操作']} empty="还没有分组。">{views.map(v => <tr key={v.id} className={tr}>
      <td className={td}><b className="font-medium">{v.displayName}</b><div className={small}>{v.id}</div></td>
      <td className={td}>{v.status !== 'live' ? <State tone="plain">待验证</State> : v.stats.live ? <State tone="good">在售</State> : <State tone="bad" note="没有能用的模型">在售</State>}</td>
      <td className={td}>{v.protocol === 'anthropic' ? 'Anthropic' : 'OpenAI'}</td>
      {[v.stats.live, v.stats.off, v.stats.keys, v.stats.users].map((n, i) => <td key={i} className={td + ' ' + num}>{n}</td>)}
      <td className={td + ' whitespace-nowrap'}><DrawerButton label="编辑" title={'编辑分组：' + v.displayName} className="underline underline-offset-2"><GroupForm view={v} upstreams={upstreams} /></DrawerButton><Link href={'/ops-2f8a/routes?group=' + encodeURIComponent(v.id)} className="ml-4 underline underline-offset-2">看路由</Link></td>
    </tr>)}</Table>
    <p className="mt-3 text-sm leading-6 text-[var(--muted)]">新建的分组先是待验证，路由审批上线后自动变成在售。修改资料不影响在售状态。「没在用的路由」包括草稿、已下线的和模拟的。</p>
  </main>
}
