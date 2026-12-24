import Link from 'next/link'
import { hasOpsAccess } from '@/lib/auth/ops'
import { displayName } from '@/lib/auth/identity'
import { partnerBoard } from '@/lib/db/queries/ops-partner'
import { formatCny } from '@/lib/money'
import { partnerEnabled } from '@/lib/pricing/tiers'
import { PARTNER_LABEL, type PartnerTier } from '@/lib/partner/apply'
import { METHOD_LABEL } from '@/lib/partner/withdraw'
import { PartnerReview } from '@/components/ops/partner-review'
export const metadata = { title: 'ops · partners', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'
const fmt = (d: Date) => d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const APP: Record<string, string> = { approved: '已通过，等对方兑换', redeemed: '已兑换', rejected: '已拒绝' }
const PAY: Record<string, string> = { paid: '已打款', rejected: '已驳回' }
const label = (t: string) => PARTNER_LABEL[t as PartnerTier] ?? t
function Table({ head, children, empty }: { head: string[]; children: React.ReactNode[]; empty: string }) {
  if (!children.length) return <p className="mt-3 text-sm text-muted">{empty}</p>
  return <div className="mt-3 overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[1020px] text-sm"><thead className="bg-card text-left text-muted"><tr>{head.map(h => <th key={h} className="whitespace-nowrap px-4 py-3 font-medium">{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
}
const tr = 'border-t border-border align-top', td = 'px-4 py-3'

export default async function Partners() {
  if (!(await hasOpsAccess())) return null
  const { applications, payouts, members, flagged } = await partnerBoard()
  const user = (id: string, u: { email: string; username: string | null }) => <Link href={'/ops-2f8a/users/' + id} className="underline underline-offset-2 hover:text-accent">{displayName(u)}</Link>
  return <main className="mx-auto max-w-6xl space-y-10 px-5 py-10">
    <div><h1 className="text-xl font-semibold">代理与提现</h1>
      {!partnerEnabled() && <p className="mt-2 text-sm text-amber-700">功能还没开启：用户看不到入口，所有人按标准售价计费。</p>}</div>
    <section><h2 className="text-lg font-semibold">提现申请</h2><p className="mt-1 text-sm text-muted">金额在用户提交时已从余额扣出。先线下打款，再点「已打款」；驳回会退回对方余额。</p>
      <Table head={['时间', '用户', '金额', '收款信息', '处理']} empty="没有提现申请。">{payouts.map(({ w, u }) => <tr key={w.id} className={tr}><td className={td + ' whitespace-nowrap'}>{fmt(w.createdAt)}</td><td className={td}>{user(w.userId, u)}</td><td className={td + ' font-semibold tabular-nums'}>{formatCny(w.amountMicroCny)}</td><td className={td}>{METHOD_LABEL[w.method]} · {w.account}<br />{w.payee}</td>
        <td className={td}>{w.status === 'pending' ? <PartnerReview kind="withdrawal" id={w.id} yes="已打款" no="驳回" withNote="备注（驳回必填）" confirmText={{ yes: `确认已经给 ${w.payee} 打款 ${formatCny(w.amountMicroCny)}？` }} /> : <>{PAY[w.status]}{w.note && <span className="text-muted">：{w.note}</span>}</>}</td></tr>)}</Table></section>
    <section><h2 className="text-lg font-semibold">代理 / 渠道申请</h2>
      <Table head={['时间', '用户', '申请', '联系方式', '说明', '处理']} empty="没有申请。">{applications.map(({ a, u }) => <tr key={a.id} className={tr}><td className={td + ' whitespace-nowrap'}>{fmt(a.createdAt)}</td><td className={td}>{user(a.userId, u)}</td><td className={td + ' whitespace-nowrap font-medium'}>{label(a.tier)}</td><td className={td}>{a.contact}</td><td className={td + ' max-w-xs whitespace-pre-wrap break-words'}>{a.detail}</td>
        <td className={td}>{a.status === 'pending' ? <PartnerReview kind="application" id={a.id} yes="通过并发码" no="拒绝" withNote="备注（对方拒绝时可见）" /> : <>{APP[a.status]}{a.note && <span className="text-muted">：{a.note}</span>}</>}</td></tr>)}</Table></section>
    <section><h2 className="text-lg font-semibold">待核对的邀请关系</h2><p className="mt-1 text-sm text-muted">好友和邀请人（或同一邀请人的其他好友）在同一网络注册，可能是自己邀请自己。确认前佣金只记账、不入账。</p>
      <Table head={['注册时间', '好友', '邀请人', '冻结的佣金', '处理']} empty="没有需要核对的。">{flagged.map(f => <tr key={f.id} className={tr}><td className={td + ' whitespace-nowrap'}>{fmt(f.createdAt)}</td><td className={td}>{user(f.id, f)}</td><td className={td}>{displayName({ email: f.inviterEmail, username: f.inviterName })}</td><td className={td + ' tabular-nums'}>{formatCny(f.pendingMicroCny)}</td>
        <td className={td}>{f.status === 'flagged' ? <PartnerReview kind="referral" id={f.id} yes="正常" no="作弊" confirmText={{ no: '判定作弊后，这个好友还没入账的佣金会全部取消，不能恢复。确认？' }} /> : '已判定作弊'}</td></tr>)}</Table></section>
    <section><h2 className="text-lg font-semibold">现有代理和渠道</h2>
      <Table head={['用户', '身份', '处理']} empty="还没有代理或渠道。">{members.map(m => <tr key={m.id} className={tr}><td className={td}>{user(m.id, m)}</td><td className={td}>{label(m.priceTier)}</td><td className={td}><PartnerReview kind="tier" id={m.id} no="改回标准售价" confirmText={{ no: '改回后对方立刻按标准售价计费。确认？' }} /></td></tr>)}</Table></section>
  </main>
}
