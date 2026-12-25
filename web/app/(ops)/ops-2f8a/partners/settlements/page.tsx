import Link from 'next/link'
import { hasOpsAccess } from '@/lib/auth/ops'
import { settlementBoard } from '@/lib/db/queries/ops-partner'
import { formatCny } from '@/lib/money'
import { HOLD_TEXT } from '@/lib/partner/labels'
import { dateText, monthText, shortMonth } from '@/lib/partner/month'
import { MEMBER_LABEL, type Tier } from '@/lib/pricing/tiers'
import { PartnerReview } from '@/components/ops/partner-review'
import { Person, Section, State, Table, button, num, query, small, td, tr } from '@/components/ops/ui'
export const metadata = { title: 'ops · 每月结算', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'
const minus = (n: number) => n > 0 ? '−' + formatCny(n) : '—'

export default async function Settlements() {
  if (!(await hasOpsAccess())) return null
  const { period, payAt, checking, rows, history } = await settlementBoard()
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0)
  const carried = sum(r => r.carried), held = rows.filter(r => r.held > 0), back = rows.filter(r => r.clawback > 0)
  const cards = [
    [shortMonth(period) + '新产生', formatCny(sum(r => r.fresh)), carried > 0 ? '另有以前没发的 ' + formatCny(carried) : checking ? '这个月已经结束' : '到现在为止'],
    ['补退收回', back.length ? '−' + formatCny(sum(r => r.clawback)) : formatCny(0), back.length ? back.length + ' 人' : '没有要收回的'],
    ['暂时不发', held.length ? '−' + formatCny(sum(r => r.held)) : formatCny(0), held.length ? held.length + ' 人，原因见下表' : '没有'],
    ['预计发放', formatCny(sum(r => r.pay)), dateText(payAt) + ' 自动进余额'],
  ]
  return <>
    <p className="mt-4 text-[15px] text-[var(--muted)]">每月 8 日自动结算上个月的佣金，直接进邀请人的云梦余额，不用手动点。{checking && '现在是 ' + shortMonth(period) + '佣金的核对期，有问题请在 ' + dateText(payAt) + ' 前处理。'}</p>
    <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{cards.map(([l, v, h]) => <div key={l} className="rounded-xl border border-[var(--border)] p-5"><div className="text-[15px] text-[var(--muted)]">{l}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{v}</div><p className={small}>{h}</p></div>)}</div>
    <Section title={shortMonth(period) + '：每个人发多少'} desc="结算前可以暂停某个人的发放，也可以随时恢复。发放后不能撤回，只能从以后的佣金里扣。">
      <Table head={['邀请人', '>新产生', '>收回', '>预计发放', '状态', '操作']} empty="这个月还没有佣金。">{rows.map(r => <tr key={r.p.id} className={tr}><td className={td}><Person u={{ ...r.p, memberNo: null }} /><div className={small}>{MEMBER_LABEL[r.p.priceTier as Tier]} · {r.p.invited} 位好友</div></td>
        <td className={td + ' ' + num}>{formatCny(r.fresh)}{r.carried > 0 && <div className={small}>以前没发 {formatCny(r.carried)}</div>}</td><td className={td + ' ' + num}>{minus(r.clawback)}{r.debt > r.clawback && <div className={small}>还差 {formatCny(r.debt - r.clawback)}</div>}</td><td className={td + ' font-semibold ' + num}>{formatCny(r.pay)}</td>
        <td className={td}>{r.pay > 0 || !r.reason ? <State tone="wait" note={[r.clawback > 0 && '以前的消费补退，收回佣金', r.held > 0 && '另有 ' + formatCny(r.held) + ' 暂时不发：' + HOLD_TEXT[r.reason!]].filter(Boolean).join('；') || undefined}>等结算</State> : <State tone="plain" note={HOLD_TEXT[r.reason]}>暂时不发</State>}</td>
        <td className={td}><div className="flex flex-wrap gap-2"><Link href={query('/ops-2f8a/partners/commissions', { inviter: r.p.id, month: r.fresh > 0 ? period : undefined })} className={button}>看明细</Link>{r.reason === 'flagged' && <Link href="/ops-2f8a/partners" className={button}>去核对</Link>}{r.p.commissionPausedAt ? <PartnerReview kind="pause" id={r.p.id} yes="恢复发放" /> : r.pay > 0 && <PartnerReview kind="pause" id={r.p.id} no="暂停发放" confirmText={{ no: '暂停后，到结算日不会给这个人发佣金，佣金照常累计。随时可以恢复。确认暂停？' }} />}</div></td></tr>)}</Table></Section>
    <Section title="以前的结算"><Table head={['月份', '结算日期', '>发放人数', '>参与结算', '>收回', '>暂时没发', '>实际发放', '状态']} empty="还没有结算过。">{history.map(h => <tr key={h.period} className={tr}><td className={td}>{monthText(h.period)}</td><td className={td}>{dateText(new Date(h.at))}</td><td className={td + ' ' + num}>{h.people} 人</td><td className={td + ' ' + num}>{formatCny(Number(h.gross))}</td><td className={td + ' ' + num}>{minus(Number(h.clawback))}</td><td className={td + ' ' + num}>{minus(Number(h.held))}</td><td className={td + ' font-semibold ' + num}>{formatCny(Number(h.paid))}</td><td className={td}><State tone={h.people ? 'good' : 'plain'}>{h.people ? '已发放' : '没有发放'}</State></td></tr>)}</Table></Section>
  </>
}
