import { hasOpsAccess } from '@/lib/auth/ops'
import { todoBoard } from '@/lib/db/queries/ops-partner'
import { formatCny } from '@/lib/money'
import { METHOD_LABEL } from '@/lib/partner/withdraw'
import { PartnerReview } from '@/components/ops/partner-review'
import { Person, Section, State, Table, TierBadge, fmtTime, num, small, td, tr } from '@/components/ops/ui'
export const metadata = { title: 'ops · 待处理', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

export default async function Todo() {
  if (!(await hasOpsAccess())) return null
  const { applications, payouts, flagged, decided } = await todoBoard()
  return <>
    <p className="mt-4 text-[15px] text-[var(--muted)]">需要你决定的事都在这里。处理完会自动消失，记录保留在其他页。</p>
    <Section title={`提现申请（${payouts.length}）`} desc="钱在用户提交时已经从余额扣出。先用支付宝或微信打款，再点「已打款」。">
      <Table head={['申请时间', '用户', '金额', '收款信息', '处理']} empty="没有要处理的提现。">{payouts.map(({ w, u }) => <tr key={w.id} className={tr}><td className={td + ' whitespace-nowrap'}>{fmtTime(w.createdAt)}</td><td className={td}><Person u={u} /></td><td className={td + ' font-semibold tabular-nums'}>{formatCny(w.amountMicroCny)}</td><td className={td}>{METHOD_LABEL[w.method]} · {w.account}<div className={small}>{w.payee}</div></td>
        <td className={td}><PartnerReview kind="withdrawal" id={w.id} yes="已打款" no="驳回并退回余额" withNote="备注（驳回必填，对方能看到）" warn="点「已打款」后不能撤销，请先完成打款。" confirmText={{ yes: `确认已经给 ${w.payee} 打款 ${formatCny(w.amountMicroCny)}？确认后不能撤销。` }} /></td></tr>)}</Table></Section>
    <Section title={`会员申请（${applications.length}）`} desc="通过后系统发会员兑换码，对方兑换后才生效。之后的调用按新价格收费，以前的不重算。">
      <Table head={['申请时间', '用户', '想成为', '说明', '处理']} empty="没有要处理的申请。">{applications.map(({ a, u, spent }) => <tr key={a.id} className={tr}><td className={td + ' whitespace-nowrap'}>{fmtTime(a.createdAt)}</td><td className={td}><Person u={u} extra={'累计消费 ' + formatCny(Number(spent))} /></td><td className={td}><TierBadge tier={a.tier} /></td><td className={td + ' max-w-xs whitespace-pre-wrap break-words'}>{a.detail}<div className={small}>联系方式：{a.contact}</div></td>
        <td className={td}><PartnerReview kind="application" id={a.id} yes="通过并发码" no="拒绝" withNote="备注（拒绝时对方能看到）" /></td></tr>)}</Table></Section>
    <Section title={`可疑的邀请（${flagged.length}）`} desc="好友和邀请人在同一个网络注册，可能是自己邀请自己。确认之前，佣金只记账、不发放。">
      <Table head={['注册时间', '好友', '邀请人', '暂停发放的佣金', '处理']} empty="没有可疑的邀请。">{flagged.map(f => <tr key={f.u.id} className={tr}><td className={td + ' whitespace-nowrap'}>{fmtTime(f.createdAt)}</td><td className={td}><Person u={f.u} /></td><td className={td}><Person u={f.inviter} /></td><td className={td + ' tabular-nums'}>{formatCny(Number(f.pending))}</td>
        <td className={td}><PartnerReview kind="referral" id={f.u.id} yes="没问题，照常发" no="是作弊，取消佣金" danger warn="取消后不能恢复，以后也不再产生佣金。" confirmText={{ no: '判定作弊后，这个好友带来的、还没发的佣金会全部取消，以后也不再产生佣金，不能恢复。确认？' }} /></td></tr>)}</Table></Section>
    {decided.length > 0 && <Section title="最近处理过的提现"><Table head={['处理时间', '用户', '>金额', '收款信息', '结果']} empty="">{decided.map(({ w, u }) => <tr key={w.id} className={tr}><td className={td + ' whitespace-nowrap'}>{fmtTime(w.decidedAt!)}</td><td className={td}><Person u={u} /></td><td className={td + ' ' + num}>{formatCny(w.amountMicroCny)}</td><td className={td}>{METHOD_LABEL[w.method]} · {w.account}<div className={small}>{w.payee}</div></td><td className={td}><State tone={w.status === 'paid' ? 'good' : 'plain'} note={w.note || undefined}>{w.status === 'paid' ? '已打款' : '已驳回，退回余额'}</State></td></tr>)}</Table></Section>}
  </>
}
