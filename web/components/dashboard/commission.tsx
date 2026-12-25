/** 个人中心和邀请返佣页共用的佣金概况。 */
import { formatCny } from '@/lib/money'
import { UNLOCK_INVITEES, VALID_SPEND_MICRO, inviteesOf } from '@/lib/partner/commission'
import { commissionSummary, holdReason } from '@/lib/partner/settle'
import { dateText, nextPayDate, payDate, shortMonth } from '@/lib/partner/month'
import { MIN_WITHDRAW_MICRO, withdrawable } from '@/lib/partner/withdraw'
import { card, panel, statLabel, statValue } from './ui'

const yuan = (micro: number) => String(micro / 1_000_000)
export async function commissionView(user: { id: string; status: string; priceTier: string; commissionPausedAt: Date | null }) {
  const [summary, invitees, available, hold] = await Promise.all([commissionSummary(user.id), inviteesOf(user.id), withdrawable(user.id), holdReason(user)])
  return { ...summary, invitees, invited: invitees.length, valid: invitees.filter(i => i.valid).length, available, hold }
}
export type CommissionView = Awaited<ReturnType<typeof commissionView>>

export function CommissionCards({ view: v }: { view: CommissionView }) {
  // 1–7 日上个月的还没结算，和更早没发的一起提示
  const waiting = v.pending.filter(p => p.period !== v.month), rest = waiting.reduce((s, p) => s + p.total, 0)
  const stats = [
    { l: '本月累计佣金', v: v.monthTotal, h: v.hold === 'locked' ? '满 ' + UNLOCK_INVITEES + ' 位有效好友后发放' : dateText(payDate(v.month)) + ' 结算进余额' },
    { l: '上次结算', v: v.last?.paidMicroCny ?? 0, h: rest > 0 ? '以前的 ' + formatCny(rest) + (v.hold ? ' 还没发' : ' 等 ' + dateText(nextPayDate(waiting[0].period, new Date())) + ' 结算') : v.last ? dateText(v.last.settledAt) + ' 已进余额（' + shortMonth(v.last.period) + '佣金）' : '还没有结算过' },
    { l: '可提现', v: v.available, h: v.available >= MIN_WITHDRAW_MICRO ? '现在就能申请' : '满 ¥' + yuan(MIN_WITHDRAW_MICRO) + ' 就能申请' },
  ]
  return <div className="mt-5 grid gap-4 sm:grid-cols-3">{stats.map(s => <div key={s.l} className={card}><div className={statLabel}>{s.l}</div><div className={statValue}>{formatCny(s.v)}</div><p className="mt-2 text-sm text-[var(--muted)]">{s.h}</p></div>)}</div>
}
/** 标准会员的解锁进度；已解锁或其他等级不显示。 */
export function UnlockProgress({ view: v }: { view: CommissionView }) {
  if (v.hold !== 'locked') return null
  return <div className={`mt-5 ${panel}`}>
    <div className="flex items-baseline justify-between gap-4 text-[15px]"><span className="font-medium">再有 {UNLOCK_INVITEES - v.valid} 位有效好友就能领取佣金</span><span className="tabular-nums text-[var(--muted)]">{v.valid} / {UNLOCK_INVITEES}</span></div>
    <div role="progressbar" aria-label="有效好友" aria-valuemin={0} aria-valuemax={UNLOCK_INVITEES} aria-valuenow={v.valid} className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--border)]"><div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${v.valid / UNLOCK_INVITEES * 100}%` }} /></div>
    <p className="mt-3 text-sm leading-6 text-[var(--muted)]">好友用自己充值的钱累计消费满 ¥{yuan(VALID_SPEND_MICRO)}，就算一位有效好友。之前的佣金会先留着，满 {UNLOCK_INVITEES} 位后在下一个结算日一起发。</p>
  </div>
}
