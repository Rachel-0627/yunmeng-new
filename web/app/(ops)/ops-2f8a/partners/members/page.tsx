import Link from 'next/link'
import { hasOpsAccess } from '@/lib/auth/ops'
import { PAGE, memberBoard } from '@/lib/db/queries/ops-partner'
import { formatCny } from '@/lib/money'
import { dateText } from '@/lib/partner/month'
import { MEMBER_LABEL, type Tier } from '@/lib/pricing/tiers'
import { PartnerReview } from '@/components/ops/partner-review'
import { Pager, Person, Table, TierBadge, button, num, pageOf, query, small, td, tr } from '@/components/ops/ui'
export const metadata = { title: 'ops · 会员', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'
const PATH = '/ops-2f8a/partners/members', TIERS = Object.keys(MEMBER_LABEL) as Tier[]

export default async function Members({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await hasOpsAccess())) return null
  const sp = await searchParams, q = String(sp.q ?? '').trim().slice(0, 100), tier = TIERS.find(t => t === sp.tier) ?? null, page = pageOf(sp.page)
  const { counts, rows } = await memberBoard(q, tier, page)
  const total = Object.values(counts).reduce((s, n) => s + n, 0), shown = tier ? counts[tier] ?? 0 : total
  const chip = (t: Tier | null, label: string, n: number) => <Link key={label} href={query(PATH, { q, tier: t ?? undefined })} className={button + (t === tier ? ' border-[var(--accent)] text-[var(--accent)]' : '')}>{label} {n}</Link>
  return <>
    <p className="mt-4 text-[15px] text-[var(--muted)]">查每个人是什么等级、谁邀请来的、带来多少好友。</p>
    <div className="mt-5 flex flex-wrap gap-3">
      <form className="flex min-w-72 flex-1 gap-2">{tier && <input type="hidden" name="tier" value={tier} />}<input name="q" defaultValue={q} placeholder="搜会员编号、邮箱或用户名" aria-label="搜会员" className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-transparent px-3.5 py-2 text-[15px]" /><button className={button}>搜索</button></form>
      <div className="flex flex-wrap gap-2">{chip(null, '全部', total)}{TIERS.map(t => chip(t, MEMBER_LABEL[t], counts[t] ?? 0))}</div>
    </div>
    <Table head={['用户', '等级', '谁邀请来的', '邀请了', '>本月消费', '操作']} empty="没有找到会员。">{rows.map(r => {
      const note = r.tier === 'standard' ? (r.applying ? '正在申请' + MEMBER_LABEL[r.applying as Tier] : r.invitedBy ? '受邀用户，不能自己申请升级' : null) : (r.since ? dateText(r.since) + ' 起，' : '') + (r.tier === 'channel' ? '按合作约定' : '长期有效')
      return <tr key={r.u.id} className={tr}><td className={td}><Person u={r.u} /></td><td className={td}><TierBadge tier={r.tier} />{note && <div className={small}>{note}</div>}</td><td className={td}>{r.inviter?.id ? <Person u={r.inviter} /> : '自己注册'}</td><td className={td + ' whitespace-nowrap'}>{r.tier === 'channel' && !r.invited ? <span className="text-[var(--muted)]">不参加邀请</span> : r.invited + ' 人'}</td><td className={td + ' ' + num}>{formatCny(Number(r.spent))}</td>
        <td className={td}>{r.tier !== 'standard' ? <PartnerReview kind="tier" id={r.u.id} no="改回标准会员" confirmText={{ no: '改回后，对方之后的调用马上按标准会员价收费。确认？' }} /> : r.applying ? <Link href="/ops-2f8a/partners" className={button}>去审核</Link>
          : <PartnerReview kind="tier" id={r.u.id} yes="设为企业合作" confirmText={{ yes: '设为企业合作后，对方之后的调用按企业合作价收费' + (r.invitedBy ? '，邀请人不再从这个人身上拿到新佣金' : '，也不再参加邀请返佣') + '。确认？' }} />}</td></tr>
    })}</Table>
    <Pager page={page} more={page * PAGE < shown} href={p => query(PATH, { q, tier: tier ?? undefined, page: String(p) })} />
    <div className="mt-8 rounded-xl border border-[var(--border)] bg-[var(--card)] p-5 text-[15px]"><h2 className="font-semibold">改等级会影响什么</h2><ul className="mt-3 list-disc space-y-2 pl-5">
      <li>马上生效，只影响之后的调用，已经扣的钱不重算。</li><li>改回标准会员后，对方按标准会员价付费，邀请佣金比例也变低。已经产生的佣金照常结算。</li><li>把受邀用户设为企业合作后，邀请人不再从这个人身上拿到新佣金。</li></ul></div>
  </>
}
