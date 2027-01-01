import Link from 'next/link'
import { hasOpsAccess } from '@/lib/auth/ops'
import { displayName } from '@/lib/auth/identity'
import { findCharges, refundHistory } from '@/lib/db/queries/ops-refunds'
import { formatCny } from '@/lib/money'
import { RefundForm } from '@/components/ops/refund-form'
import { PageHead, Person, Section, Table, button, fmtTime, num, query, page, small, td, tr } from '@/components/ops/ui'
export const metadata = { title: '补退' }
export const dynamic = 'force-dynamic'
const PATH = '/ops-2f8a/refunds'

export default async function Refunds({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await hasOpsAccess())) return null
  const sp = await searchParams, q = String(sp.q ?? '').trim().slice(0, 100)
  const [found, history] = await Promise.all([q ? findCharges(q) : null, refundHistory()])
  const picked = found?.charges.find(c => c.requestId === sp.charge) ?? (found?.charges.length === 1 ? found.charges[0] : null)
  const what = (c: { createdAt: Date; who: string; modelId: string; detail: string; revenueMicroCny: number }) => [fmtTime(c.createdAt), c.who, c.modelId + ' ' + c.detail, formatCny(c.revenueMicroCny)].join(' · ')
  return <main className={page}>
    <PageHead title="补退">已经扣了钱，后来发现是我们或上游的问题，在这里把钱退给客户。调用失败会自动退钱，不用在这里处理。</PageHead>
    <form className="mt-5 flex flex-wrap gap-2"><input name="q" defaultValue={q} placeholder="先找消费：客户的编号、邮箱、用户名，或请求 ID" aria-label="找消费" className="w-[28rem] max-w-full rounded-lg border border-[var(--border)] bg-transparent px-3.5 py-2 text-[15px]" /><button className={button}>查找</button></form>
    {found?.note && <p className="mt-3 text-[15px] text-amber-800 dark:text-amber-300">{found.note}</p>}
    {picked && <RefundForm key={picked.requestId} requestId={picked.requestId} label={what(picked)} left={picked.revenueMicroCny - picked.refundedMicroCny} />}
    {found && found.charges.length > 1 && !picked && <Section title="选要退的那一笔" desc={`${found.charges[0].who} 最近的消费`}><Table head={['时间', '用了什么', '>扣了', '>已补退', '']} empty="">{found.charges.map(c => <tr key={c.requestId} className={tr}><td className={td + ' whitespace-nowrap'}>{fmtTime(c.createdAt)}</td><td className={td}>{c.modelId}<div className={small}>{c.detail}</div></td><td className={td + ' ' + num}>{formatCny(c.revenueMicroCny)}</td><td className={td + ' ' + num}>{c.refundedMicroCny ? formatCny(c.refundedMicroCny) : '—'}</td><td className={td}>{c.refundedMicroCny < c.revenueMicroCny ? <Link href={query(PATH, { q, charge: c.requestId })} className={button}>退这笔</Link> : <span className="text-[var(--muted)]">已全部退过</span>}</td></tr>)}</Table></Section>}
    <Section title="以前的补退"><Table head={['补退时间', '客户和消费', '>退了', '原因', '操作人']} empty="还没有补退过。">{history.map(({ r, u, charge, actor }) => <tr key={r.id} className={tr}><td className={td + ' whitespace-nowrap'}>{fmtTime(r.createdAt)}</td><td className={td}><Person u={{ ...u, memberNo: null }} />{charge && <div className={small}>{fmtTime(charge.at)} · {charge.model}</div>}</td><td className={td + ' ' + num}>{formatCny(r.amountMicroCny)}</td><td className={td + ' max-w-xs break-words'}>{r.reason}</td>
      <td className={td}>{actor?.email ? displayName({ email: actor.email, username: actor.username }) : '—'}</td></tr>)}</Table></Section>
  </main>
}
