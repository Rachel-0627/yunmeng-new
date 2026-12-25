import Link from 'next/link'
import { latestApplication, type PartnerTier } from '@/lib/partner/apply'
import { UNLOCK_INVITEES } from '@/lib/partner/commission'
import { MEMBER_LABEL, type Tier } from '@/lib/pricing/tiers'

const TIERS: { k: Tier; how: string; lines: string[] }[] = [
  { k: 'standard', how: '注册就是', lines: ['按标准会员价计费', '可以邀请好友，佣金比例较低', `满 ${UNLOCK_INVITEES} 位有效好友后发放佣金`] },
  { k: 'agent', how: '申请，审核通过后兑换', lines: ['按高级会员价计费，每个模型都更低', '邀请佣金比例更高', '佣金不用解锁'] },
  { k: 'channel', how: '联系我们，单独商定', lines: ['按企业合作价计费', '价格和用量写在合作约定里', '不参加邀请返佣'] },
]
const UP = '/dashboard/account/upgrade'
const button = 'inline-block whitespace-nowrap rounded-lg border border-[var(--border)] px-4 py-2 text-[15px] font-medium hover:border-[var(--accent)]'
const primary = 'inline-block whitespace-nowrap rounded-lg bg-[var(--accent)] px-5 py-2.5 text-[15px] font-medium text-white dark:text-black'

/** 三种会员对比与申请、兑换入口。受邀用户和企业合作不显示。 */
export async function TierCards({ userId, tier }: { userId: string; tier: Tier }) {
  const last = await latestApplication(userId), pending = last?.status === 'pending', usable = last?.status === 'approved' && last.codeExpiresAt! > new Date()
  const action = (k: Tier) => {
    if (k === tier || k === 'standard') return null
    if (last?.tier === k && pending) return <p className="text-[15px] font-medium text-[var(--muted)]">申请审核中</p>
    if (last?.tier === k && usable) return <Link href={UP} className={primary}>去兑换</Link>
    return pending || usable ? null : <Link href={UP + '?tier=' + k} className={k === 'agent' ? primary : button}>申请{MEMBER_LABEL[k]}</Link>
  }
  return <>
    {usable && <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/5 px-5 py-4 text-[15px]"><span><strong className="font-semibold">{MEMBER_LABEL[last.tier as PartnerTier]}申请已通过。</strong>兑换后马上生效，{last.codeExpiresAt!.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })} 前有效。</span><Link href={UP} className={primary}>去兑换</Link></div>}
    {last?.status === 'rejected' && last.tier !== tier && <p className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-5 py-4 text-[15px]">上次的{MEMBER_LABEL[last.tier as PartnerTier]}申请没有通过{last.note ? '：' + last.note : ''}。可以修改后重新申请。</p>}
    <div className="mt-5 grid gap-4 md:grid-cols-3">{TIERS.map(({ k, how, lines }) => { const a = action(k); return <div key={k} className={'flex flex-col rounded-xl border bg-[var(--bg)] p-5 ' + (k === tier ? 'border-[var(--accent)] shadow-[0_0_0_1px_var(--accent)]' : 'border-[var(--border)]')}>
      <div className="flex items-center justify-between gap-2"><h3 className="text-[17px] font-semibold">{MEMBER_LABEL[k]}</h3>{k === tier && <span className="text-sm font-medium text-[var(--accent)]">当前等级</span>}</div>
      <p className="mt-1 text-sm text-[var(--muted)]">{how}</p>
      <ul className="mt-4 flex-1 space-y-2 text-[15px] leading-6">{lines.map(l => <li key={l} className="flex gap-2.5"><span aria-hidden className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]/50" />{l}</li>)}</ul>
      {a && <div className="mt-5">{a}</div>}
    </div> })}</div>
    {!usable && !pending && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-5 py-4"><span className="text-[15px]">已经拿到会员兑换码？</span><Link href={UP + '?tier=code'} className={button}>输入兑换码</Link></div>}
  </>
}
