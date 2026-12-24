import { notFound } from 'next/navigation'
import { site } from '@/lib/site'
import { getCurrentUser } from '@/lib/auth'
import { displayName } from '@/lib/auth/identity'
import { formatCny } from '@/lib/money'
import { partnerEnabled } from '@/lib/pricing/tiers'
import { ensureInviteCode } from '@/lib/partner/invite'
import { HOLD_DAYS, UNLOCK_INVITEES, VALID_SPEND_MICRO, commissionByInvitee, commissionTotals, inviteesOf, releaseCommissions } from '@/lib/partner/commission'
import { METHOD_LABEL, MIN_WITHDRAW_MICRO, listMyWithdrawals, withdrawable } from '@/lib/partner/withdraw'
import { CopyBox, WithdrawForm } from '@/components/dashboard/partner-forms'
import { PageHeader, SectionTitle, card, note, panel, statLabel, statValue, table, tableWrap, td, th, thead } from '@/components/dashboard/ui'

export const metadata = { title: `邀请返佣 — ${site.name}` }
export const dynamic = 'force-dynamic'
const day = (d: Date) => d.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })
const yuan = (micro: number) => String(micro / 1_000_000)
/** 只露出账号开头，不把好友的完整邮箱给邀请人看 */
const mask = (name: string) => { const at = name.indexOf('@'); return name.slice(0, 2) + '***' + (at > 0 ? name.slice(at) : '') }
const STATUS: Record<string, string> = { pending: '审核中', paid: '已打款', rejected: '未通过，已退回余额' }

export default async function Referral() {
  const user = await getCurrentUser()
  if (!user) return null
  if (!partnerEnabled() || user.priceTier === 'channel') notFound()
  await releaseCommissions(user.id)
  const [code, invitees, byInvitee, totals, available, history] = await Promise.all([ensureInviteCode(user), inviteesOf(user.id), commissionByInvitee(user.id), commissionTotals(user.id), withdrawable(user.id), listMyWithdrawals(user.id)])
  const agent = user.priceTier === 'agent', valid = invitees.filter(i => i.valid).length, unlocked = agent || valid >= UNLOCK_INVITEES
  const open = history.some(w => w.status === 'pending')
  const origin = (process.env.APP_URL ?? '').replace(/\/+$/, '')
  const stats = [
    { l: '待入账佣金', v: formatCny(totals.pending), h: unlocked ? `每笔满 ${HOLD_DAYS} 天后自动进余额` : '解锁后自动进余额' },
    { l: '已入账佣金', v: formatCny(totals.credited), h: '已进云梦余额，可直接使用' },
    { l: '可提现', v: formatCny(available), h: '已入账、还没用掉的佣金' },
  ]
  return <>
    <PageHeader title="邀请返佣" desc="好友通过你的链接注册后，他每次用自己充值的钱消费，你都能拿到佣金，最高为消费额的 20%。" />
    <div className={`mt-8 space-y-5 ${card}`}>
      <CopyBox label="邀请链接" value={origin + '/i/' + code} />
      <CopyBox label="邀请码（好友注册时也可以手动填）" value={code} />
    </div>
    <div className="mt-6 grid gap-4 sm:grid-cols-3">{stats.map(s => <div key={s.l} className={card}><div className={statLabel}>{s.l}</div><div className={statValue}>{s.v}</div><p className="mt-2 text-sm text-[var(--muted)]">{s.h}</p></div>)}</div>
    {!unlocked && <div className={`mt-6 ${panel}`}>
      <div className="flex items-baseline justify-between gap-4 text-[15px]"><span className="font-medium">佣金还没解锁</span><span className="tabular-nums text-[var(--muted)]">{valid} / {UNLOCK_INVITEES} 位有效好友</span></div>
      <div role="progressbar" aria-label="解锁进度" aria-valuemin={0} aria-valuemax={UNLOCK_INVITEES} aria-valuenow={valid} className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--border)]"><div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${valid / UNLOCK_INVITEES * 100}%` }} /></div>
      <p className="mt-3 text-sm leading-6 text-[var(--muted)]">好友用自己充值的钱累计消费满 ¥{yuan(VALID_SPEND_MICRO)}，就算一位有效好友。满 {UNLOCK_INVITEES} 位后解锁，之前的佣金也一起给你。</p>
    </div>}

    <SectionTitle className="mt-12">提现</SectionTitle>
    <div className={`mt-5 ${card}`}>
      {open ? <p className="text-[15px] text-[var(--muted)]">你有一笔提现正在审核，处理完可以再申请。</p>
        : available >= MIN_WITHDRAW_MICRO ? <WithdrawForm maxYuan={(available / 1_000_000).toFixed(2)} minYuan={yuan(MIN_WITHDRAW_MICRO)} />
        : <p className="text-[15px] text-[var(--muted)]">可提现佣金满 ¥{yuan(MIN_WITHDRAW_MICRO)} 就能申请。自己充值的钱不能提现。</p>}
    </div>
    {history.length > 0 && <div className={`mt-5 ${tableWrap}`}><table className={`${table} min-w-[560px]`}><thead className={thead}><tr><th className={th}>申请日期</th><th className={th}>金额</th><th className={th}>收款方式</th><th className={th}>状态</th></tr></thead>
      <tbody>{history.map(w => <tr key={w.id} className="border-t border-[var(--border)]"><td className={`${td} text-[var(--muted)]`}>{day(w.createdAt)}</td><td className={`${td} tabular-nums`}>{formatCny(w.amountMicroCny)}</td><td className={td}>{METHOD_LABEL[w.method]}</td><td className={td}>{STATUS[w.status]}{w.status === 'rejected' && w.note && <span className="text-[var(--muted)]">：{w.note}</span>}</td></tr>)}</tbody></table></div>}

    <SectionTitle className="mt-12">我邀请的好友（{invitees.length}）</SectionTitle>
    {invitees.length === 0 ? <p className={`mt-5 ${panel} text-[15px] text-[var(--muted)]`}>还没有好友注册。把上面的链接发给朋友试试。</p>
      : <div className={`mt-5 ${tableWrap}`}><table className={`${table} min-w-[560px]`}><thead className={thead}><tr><th className={th}>好友</th><th className={th}>注册日期</th><th className={th}>状态</th><th className={`${th} text-right`}>给你带来的佣金</th></tr></thead>
        <tbody>{invitees.map(i => <tr key={i.id} className="border-t border-[var(--border)]"><td className={td}>{mask(displayName(i))}</td><td className={`${td} text-[var(--muted)]`}>{day(i.createdAt)}</td>
          <td className={td}>{i.referralStatus === 'flagged' ? '核对中' : i.referralStatus === 'blocked' ? '不符合规则' : i.valid ? '有效好友' : <span className="text-[var(--muted)]">消费未满 ¥{yuan(VALID_SPEND_MICRO)}</span>}</td>
          <td className={`${td} text-right tabular-nums`}>{formatCny(byInvitee.get(i.id) ?? 0)}</td></tr>)}</tbody></table></div>}
    <p className={note}>只计算你直接邀请的好友，好友再邀请的人不计入。自己邀请自己的，佣金会取消。</p>
  </>
}
