import Link from 'next/link'
import { hasOpsAccess } from '@/lib/auth/ops'
import { displayName } from '@/lib/auth/identity'
import { commissionBoard, itemLabel } from '@/lib/db/queries/ops-partner'
import { formatCny } from '@/lib/money'
import { HOLD_TEXT, NO_COMMISSION } from '@/lib/partner/labels'
import { dateText, nextPayDate, shortMonth } from '@/lib/partner/month'
import { MEMBER_LABEL, type Tier } from '@/lib/pricing/tiers'
import { Pager, Person, State, Table, button, fmtTime, num, pageOf, query, small, td } from '@/components/ops/ui'
export const metadata = { title: 'ops · 佣金明细', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'
const PATH = '/ops-2f8a/partners/commissions'
type Row = Awaited<ReturnType<typeof commissionBoard>>['rows'][number]
const pct = (bps: number) => bps / 100 + '%'

function Status({ r }: { r: Row }) {
  const { c, refund } = r
  const back = refund && c.reversedMicroCny > 0 ? dateText(refund.createdAt) + ' 补退，' + (refund.clawbackMode === 'direct' ? '从 ' + shortMonth(c.period) + '佣金里去掉' : refund.clawbackLeftMicroCny > 0 ? '从下次结算扣' : '已从 ' + shortMonth(refund.clawbackPeriod!) + '佣金扣') : null
  if (c.status === 'none') { const [t, n] = NO_COMMISSION[c.reason ?? ''] ?? ['没有佣金', '']; return <State tone="plain" note={n}>{t}</State> }
  if (c.status === 'reversed') return <State tone="bad" note={c.reason === 'cheat' ? '判定作弊，已取消' : back}>{c.reason === 'cheat' ? '已取消' : '已收回'}</State>
  if (c.reversedMicroCny >= c.amountMicroCny) return <State tone="bad" note={back}>已收回</State>
  const part = c.reversedMicroCny > 0 ? <>已收回 {formatCny(c.reversedMicroCny)}<br />{back}</> : null
  if (c.status === 'credited') return <State tone="good" note={<>{r.settledAt ? dateText(r.settledAt) + ' 结算' : ''}{part && <><br />{part}</>}</>}>已发放</State>
  if (r.hold) return <State tone="plain" note={<>{HOLD_TEXT[r.hold]}{part && <><br />{part}</>}</>}>暂时不发</State>
  return <State tone="wait" note={<>{dateText(nextPayDate(c.period, new Date()))} 发放{part && <><br />{part}</>}</>}>等结算</State>
}
function How({ r }: { r: Row }) {
  const { c } = r, profit = c.revenueMicroCny - c.costMicroCny - c.feeMicroCny, one = c.lines.length === 1 ? c.lines[0] : null
  const box = (l: string, v: string, good = false) => <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-4 py-2 text-center"><div className="text-sm text-[var(--muted)]">{l}</div><div className={'mt-0.5 text-lg font-semibold tabular-nums' + (good ? ' text-[var(--accent)]' : '')}>{v}</div></div>
  const op = (s: string) => <span aria-hidden className="text-lg text-[var(--muted)]">{s}</span>
  const full = c.lines.reduce((s, l) => s + l.amount, 0), partial = c.paidMicroCny < c.revenueMicroCny
  return <details className="group"><summary className="cursor-pointer text-sm font-medium text-[var(--accent)]">怎么算的</summary><div className="mt-3 rounded-lg bg-[var(--card)] p-4">
    <div className="flex flex-wrap items-center gap-3">{box('好友付了', formatCny(c.revenueMicroCny))}{op('−')}{box('进货价', formatCny(c.costMicroCny))}{op('−')}{box('手续费 ' + pct(c.feeBps), formatCny(c.feeMicroCny))}{op('=')}{box('利润', formatCny(profit))}{op('×')}{box('佣金比例', one ? pct(one.bps) : '见下表')}{op('=')}{box(partial ? '全部算时的佣金' : '佣金', formatCny(full), !partial)}</div>
    {!one && <table className="mt-4 text-sm"><thead className="text-left text-[var(--muted)]"><tr>{['计费项', '好友付了', '进货价', '手续费', '利润', '比例', '佣金'].map(h => <th key={h} className="pr-6 font-medium">{h}</th>)}</tr></thead><tbody>{c.lines.map(l => <tr key={l.item}>{[itemLabel(l.item), formatCny(l.revenue), formatCny(l.cost), formatCny(l.fee), formatCny(l.revenue - l.cost - l.fee), pct(l.bps), formatCny(l.amount)].map((v, i) => <td key={i} className="pr-6 pt-1.5 tabular-nums">{v}</td>)}</tr>)}</tbody></table>}
    <p className="mt-3 text-sm text-[var(--muted)]">{one ? pct(one.bps) + ' 是 ' + c.modelId + ' ' + itemLabel(one.item) + '给' : '比例是每个计费项给'}{MEMBER_LABEL[c.inviterTier as Tier]}邀请人的，在「会员价格」里设置。{partial && '这笔里只有 ' + formatCny(c.paidMicroCny) + ' 是好友自己充值的钱，按这部分折算，佣金是 ' + formatCny(c.amountMicroCny) + '。'}付完佣金，云梦留下 {formatCny(profit - c.amountMicroCny)}。</p>
  </div></details>
}
export default async function Commissions({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (!(await hasOpsAccess())) return null
  const sp = await searchParams, q = String(sp.q ?? '').trim().slice(0, 100), page = pageOf(sp.page)
  const inviterId = /^[0-9a-f-]{36}$/.test(sp.inviter ?? '') ? sp.inviter : undefined, period = /^\d{4}-\d{2}$/.test(sp.month ?? '') ? sp.month : undefined
  const { rows, more } = await commissionBoard({ inviterId, q, period }, page)
  return <>
    <p className="mt-4 text-[15px] text-[var(--muted)]">好友每次消费算一笔佣金。点「怎么算的」，能看到每一步。</p>
    <div className="mt-5 grid gap-4 md:grid-cols-2">
      <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/5 p-5"><h2 className="font-semibold text-[var(--accent)]">算佣金</h2><p className="mt-1.5 text-[15px]">好友调用成功、最终扣掉的钱。充值不算，花掉才算。</p></div>
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5"><h2 className="font-semibold">不算佣金</h2><p className="mt-1.5 text-[15px]">没花的余额、调用失败退回的钱、赠送和补偿的额度、好友自己的佣金。</p></div>
    </div>
    <form className="mt-5 flex flex-wrap items-center gap-2">{inviterId && <input type="hidden" name="inviter" value={inviterId} />}{period && <input type="hidden" name="month" value={period} />}<input name="q" defaultValue={q} placeholder="按好友的编号、邮箱或用户名查" aria-label="查好友" className="w-80 max-w-full rounded-lg border border-[var(--border)] bg-transparent px-3.5 py-2 text-[15px]" /><button className={button}>搜索</button>
      {(inviterId || period || q) && <><span className="ml-2 text-[15px] text-[var(--muted)]">只看{period ? ' ' + shortMonth(period) : ''}{inviterId && rows[0] ? ' ' + displayName(rows[0].inviter) + ' 邀请的好友' : inviterId ? '某位邀请人的好友' : ''}{q ? '「' + q + '」' : ''}</span><Link href={PATH} className="text-[15px] font-medium text-[var(--accent)]">看全部</Link></>}</form>
    <Table head={['时间', '好友', '用了什么', '>好友付了', '邀请人', '>佣金', '状态']} empty="还没有佣金记录。" min={1040}>{rows.flatMap(r => {
      const { c } = r, gone = c.reversedMicroCny >= c.amountMicroCny
      return [<tr key={c.requestId} className="border-t border-[var(--border)] align-top"><td className={td + ' whitespace-nowrap'}>{fmtTime(c.createdAt)}</td><td className={td}><Person u={{ ...r.invitee, memberNo: null }} /></td><td className={td}>{c.modelId}{r.detail && <div className={small}>{r.detail}</div>}</td><td className={td + ' ' + num}>{formatCny(c.revenueMicroCny)}</td><td className={td}><Person u={{ ...r.inviter, memberNo: null }} /><div className={small}>{MEMBER_LABEL[c.inviterTier as Tier]}</div></td>
        <td className={td + ' font-semibold ' + num}>{c.status === 'none' ? <span className="font-normal">没有</span> : gone ? <s className="font-normal">{formatCny(c.amountMicroCny)}</s> : formatCny(c.amountMicroCny - c.reversedMicroCny)}</td><td className={td}><Status r={r} /></td></tr>,
      ...(c.lines.length ? [<tr key={c.requestId + '-how'}><td colSpan={7} className="px-4 pb-4"><How r={r} /></td></tr>] : [])]
    })}</Table>
    <Pager page={page} more={more} href={p => query(PATH, { q, inviter: inviterId, month: period, page: String(p) })} />
  </>
}
