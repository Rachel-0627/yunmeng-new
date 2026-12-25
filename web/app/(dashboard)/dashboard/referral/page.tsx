import { notFound } from 'next/navigation'
import { site } from '@/lib/site'
import { getCurrentUser } from '@/lib/auth'
import { displayName } from '@/lib/auth/identity'
import { commissionFlow } from '@/lib/db/queries/ops-partner'
import { formatCny } from '@/lib/money'
import { partnerEnabled } from '@/lib/pricing/tiers'
import { ensureInviteCode } from '@/lib/partner/invite'
import { VALID_SPEND_MICRO, commissionByInvitee } from '@/lib/partner/commission'
import { dateText, monthOf, monthText, nextPayDate } from '@/lib/partner/month'
import { METHOD_LABEL, MIN_WITHDRAW_MICRO, listMyWithdrawals } from '@/lib/partner/withdraw'
import { CommissionCards, UnlockProgress, commissionView, type CommissionView } from '@/components/dashboard/commission'
import { CopyBox, WithdrawForm } from '@/components/dashboard/partner-forms'
import { PageHeader, SectionTitle, card, note, panel, table, tableWrap, td, th, thead } from '@/components/dashboard/ui'

export const metadata = { title: `邀请返佣 — ${site.name}` }
export const dynamic = 'force-dynamic'
const yuan = (micro: number) => String(micro / 1_000_000)
/** 只露出账号开头，不把好友的完整邮箱给邀请人看 */
const mask = (name: string) => { const at = name.indexOf('@'); return name.slice(0, 2) + '***' + (at > 0 ? name.slice(at) : '') }
const STATUS: Record<string, string> = { pending: '审核中', paid: '已打款', rejected: '未通过，已退回余额' }

/** 没发的按月份列在前面，已结算的在后面。 */
function months(v: CommissionView) {
  const now = new Date()
  const open = v.pending.filter(p => p.total > 0 || p.period === v.month)
  if (!open.some(p => p.period === v.month)) open.unshift({ period: v.month, total: v.monthTotal })
  return [
    ...open.map(p => {
      const settled = v.settlements.some(s => s.period >= p.period) // 结算日已过但当时没发
      return { key: 'p' + p.period, period: p.period, status: p.period === v.month ? '累计中' : v.hold === 'locked' ? '有效好友还不够，先留着' : v.hold || settled ? '核对中，暂时没发' : '等结算', date: v.hold ? '—' : dateText(nextPayDate(p.period, now)), amount: p.total, extra: '' }
    }),
    ...v.settlements.filter(s => s.paidMicroCny > 0 || s.clawbackMicroCny > 0).map(s => ({ key: s.id, period: s.period, status: s.paidMicroCny > 0 ? '已进余额' : '已抵扣退款', date: dateText(s.settledAt), amount: s.paidMicroCny, extra: s.clawbackMicroCny > 0 ? '好友以前的消费退款，扣回佣金 ' + formatCny(s.clawbackMicroCny) : '' })),
  ]
}

export default async function Referral() {
  const user = await getCurrentUser()
  if (!user) return null
  if (!partnerEnabled() || user.priceTier === 'channel') notFound()
  const [code, view, byInvitee, history, flow] = await Promise.all([ensureInviteCode(user), commissionView(user), commissionByInvitee(user.id, monthOf(new Date())), listMyWithdrawals(user.id), commissionFlow(user.id)])
  const { available, invitees } = view
  const open = history.some(w => w.status === 'pending')
  const origin = (process.env.APP_URL ?? '').replace(/\/+$/, '')
  return <>
    <PageHeader title="邀请返佣" desc="好友每次调用模型产生消费，你就有佣金；只充值、没消费不产生佣金。每月 8 日结算上个月的，自动进余额。" />
    <div className={`mt-8 space-y-5 ${card}`}>
      <CopyBox label="邀请链接" value={origin + '/i/' + code} />
      <CopyBox label="邀请码（好友注册时也可以手动填）" value={code} />
    </div>
    <UnlockProgress view={view} />
    <CommissionCards view={view} />

    <SectionTitle className="mt-12">每月结算</SectionTitle>
    <div className={`mt-5 ${tableWrap}`}><table className={`${table} min-w-[560px]`}><thead className={thead}><tr><th className={th}>月份</th><th className={th}>状态</th><th className={th}>结算日期</th><th className={`${th} text-right`}>佣金</th></tr></thead>
      <tbody>{months(view).map(m => <tr key={m.key} className="border-t border-[var(--border)]"><td className={td}>{monthText(m.period)}</td><td className={td}>{m.status}{m.extra && <div className="text-sm text-[var(--muted)]">{m.extra}</div>}</td><td className={`${td} text-[var(--muted)]`}>{m.date}</td><td className={`${td} text-right tabular-nums`}>{formatCny(m.amount)}</td></tr>)}</tbody></table></div>

    <SectionTitle className="mt-12">提现</SectionTitle>
    <div className={`mt-5 ${card}`}>
      <p className="text-[15px] font-medium">可提现 {formatCny(available)}</p>
      <p className="mt-1 mb-4 text-[15px] text-[var(--muted)]">已进余额 {formatCny(flow.earned)}，已申请提现 {formatCny(flow.out)}。自己充值的钱不能提现。</p>
      {open ? <p className="text-[15px] text-[var(--muted)]">你有一笔提现正在审核，处理完可以再申请。</p>
        : available >= MIN_WITHDRAW_MICRO ? <WithdrawForm maxYuan={(available / 1_000_000).toFixed(2)} minYuan={yuan(MIN_WITHDRAW_MICRO)} />
        : <p className="text-[15px] text-[var(--muted)]">可提现佣金满 ¥{yuan(MIN_WITHDRAW_MICRO)} 就能申请。</p>}
    </div>
    {history.length > 0 && <div className={`mt-5 ${tableWrap}`}><table className={`${table} min-w-[560px]`}><thead className={thead}><tr><th className={th}>申请日期</th><th className={th}>金额</th><th className={th}>收款方式</th><th className={th}>状态</th></tr></thead>
      <tbody>{history.map(w => <tr key={w.id} className="border-t border-[var(--border)]"><td className={`${td} text-[var(--muted)]`}>{dateText(w.createdAt)}</td><td className={`${td} tabular-nums`}>{formatCny(w.amountMicroCny)}</td><td className={td}>{METHOD_LABEL[w.method]}</td><td className={td}>{STATUS[w.status]}{w.status === 'rejected' && w.note && <span className="text-[var(--muted)]">：{w.note}</span>}</td></tr>)}</tbody></table></div>}

    <SectionTitle className="mt-12">我邀请的好友（{invitees.length}）</SectionTitle>
    {invitees.length === 0 ? <p className={`mt-5 ${panel} text-[15px] text-[var(--muted)]`}>还没有好友注册。把上面的链接发给朋友试试。</p>
      : <div className={`mt-5 ${tableWrap}`}><table className={`${table} min-w-[560px]`}><thead className={thead}><tr><th className={th}>好友</th><th className={th}>注册日期</th><th className={th}>状态</th><th className={`${th} text-right`}>本月佣金</th></tr></thead>
        <tbody>{invitees.map(i => <tr key={i.id} className="border-t border-[var(--border)]"><td className={td}>{mask(displayName(i))}</td><td className={`${td} text-[var(--muted)]`}>{dateText(i.createdAt)}</td>
          <td className={td}>{i.referralStatus === 'flagged' ? '核对中' : i.referralStatus === 'blocked' ? '不符合规则' : i.valid ? '有效好友' : i.paidMicroCny === 0 ? <span className="text-[var(--muted)]">还没消费</span> : <span className="text-[var(--muted)]">消费未满 ¥{yuan(VALID_SPEND_MICRO)}</span>}</td>
          <td className={`${td} text-right tabular-nums`}>{formatCny(byInvitee.get(i.id) ?? 0)}</td></tr>)}</tbody></table></div>}
    <p className={note}>只计算你直接邀请的好友。佣金按好友的实际消费算，花赠送额度的不算，不同模型的佣金不同。自己邀请自己的，佣金会取消。</p>
  </>
}
