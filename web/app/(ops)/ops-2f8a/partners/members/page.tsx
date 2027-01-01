import { hasOpsAccess } from '@/lib/auth/ops'
import { memberBoard } from '@/lib/db/queries/ops-partner'
import { formatCny } from '@/lib/money'
import { Pager, Person, Table, button, num, pageOf, query, td, tr } from '@/components/ops/ui'
export const metadata = { title: '邀请关系' }
export const dynamic = 'force-dynamic'
const PATH = '/ops-2f8a/partners/members'

export default async function Members({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await hasOpsAccess())) return null
  const sp = await searchParams, q = String(sp.q ?? '').trim().slice(0, 100), page = pageOf(sp.page)
  const { more, rows } = await memberBoard(q, page)
  return <>
    <p className="mt-4 text-[15px] text-[var(--muted)]">查每个人是谁邀请来的、带来多少好友。</p>
    <form className="mt-5 flex max-w-xl gap-2"><input name="q" defaultValue={q} placeholder="搜会员编号、邮箱或用户名" aria-label="搜用户" className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-transparent px-3.5 py-2 text-[15px]" /><button className={button}>搜索</button></form>
    <Table head={['用户', '谁邀请来的', '邀请了', '>本月消费']} empty="没有找到用户。" min={640}>{rows.map(r => <tr key={r.u.id} className={tr}><td className={td}><Person u={r.u} /></td><td className={td}>{r.inviter?.id ? <Person u={r.inviter} /> : '自己注册'}</td><td className={td + ' whitespace-nowrap'}>{r.invited} 人</td><td className={td + ' ' + num}>{formatCny(Number(r.spent))}</td></tr>)}</Table>
    <Pager page={page} more={more} href={p => query(PATH, { q, page: String(p) })} />
  </>
}
