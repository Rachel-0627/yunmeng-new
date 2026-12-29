/** 后台各页共用的小组件。 */
import Link from 'next/link'
import { displayName } from '@/lib/auth/identity'
import { formatMemberNo } from '@/lib/auth/member-no'
import { MEMBER_LABEL, type Tier } from '@/lib/pricing/tiers'

const TIME = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
/** 后台统一的时间写法：北京时间，带年份，如 2026/12/29 13:05。只写日期用 lib/partner/month.ts 的 dateText。 */
export const fmtTime = (d: Date | null | undefined) => d ? TIME.format(d) : '—'
/** 每个页面开头的标题和说明。标题和菜单里的名字一致。 */
export const PageHead = ({ title, children }: { title: string; children?: React.ReactNode }) => <header><h1 className="text-2xl font-semibold">{title}</h1>{children && <p className="mt-2 text-[15px] leading-7 text-[var(--muted)]">{children}</p>}</header>
export const page = 'mx-auto max-w-6xl px-5 py-10'
export const small = 'mt-1 text-sm text-[var(--muted)]'
export const button = 'inline-block whitespace-nowrap rounded-lg border border-[var(--border)] px-3.5 py-2 text-[15px] font-medium hover:border-[var(--accent)]'
export const td = 'px-4 py-3.5', tr = 'border-t border-[var(--border)] align-top', num = 'text-right tabular-nums'

/** head 里以「>」开头的列右对齐。 */
export function Table({ head, children, empty, min = 960 }: { head: string[]; children: React.ReactNode[]; empty: string; min?: number }) {
  if (!children.length) return <p className="mt-4 text-[15px] text-[var(--muted)]">{empty}</p>
  return <div className="mt-4 overflow-x-auto rounded-xl border border-[var(--border)]"><table className="w-full text-[15px]" style={{ minWidth: min }}>
    <thead className="bg-[var(--card)] text-left text-[var(--muted)]"><tr>{head.map(h => <th key={h} className={'whitespace-nowrap px-4 py-3 font-medium' + (h.startsWith('>') ? ' text-right' : '')}>{h.replace('>', '')}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
}
export function Person({ u, extra }: { u: { id: string; email: string; username: string | null; memberNo?: string | null }; extra?: string }) {
  return <><Link href={'/ops-2f8a/users/' + u.id} className="break-all hover:text-[var(--accent)] hover:underline">{displayName(u)}</Link>{(u.memberNo || extra) && <div className={small}>{[u.memberNo && '编号 ' + formatMemberNo(u.memberNo), extra].filter(Boolean).join(' · ')}</div>}</>
}
export const TIER_BADGE: Record<Tier, string> = {
  standard: 'border border-[var(--border)] bg-[var(--card)] text-[var(--muted)]', agent: 'bg-[var(--accent)]/10 text-[var(--accent)]', channel: 'bg-[var(--fg)] text-[var(--bg)]',
}
const TONE = { wait: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300', good: TIER_BADGE.agent, bad: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300', plain: TIER_BADGE.standard }
const pill = 'inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-medium '
export const TierBadge = ({ tier }: { tier: string }) => <span className={pill + TIER_BADGE[tier as Tier]}>{MEMBER_LABEL[tier as Tier]}</span>
export const State = ({ tone, children, note }: { tone: keyof typeof TONE; children: React.ReactNode; note?: React.ReactNode }) => <><span className={pill + TONE[tone]}>{children}</span>{note && <div className={small}>{note}</div>}</>
export function Section({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return <section className="mt-10"><h2 className="text-lg font-semibold">{title}</h2>{desc && <p className="mt-1 text-[15px] text-[var(--muted)]">{desc}</p>}{children}</section>
}
export function Pager({ page, more, href }: { page: number; more: boolean; href: (p: number) => string }) {
  if (page === 1 && !more) return null
  return <div className="mt-4 flex items-center gap-3">{page > 1 && <Link className={button} href={href(page - 1)}>上一页</Link>}<span className="text-sm text-[var(--muted)]">第 {page} 页</span>{more && <Link className={button} href={href(page + 1)}>下一页</Link>}</div>
}
export const pageOf = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1 }
export const query = (path: string, q: Record<string, string | undefined>) => { const s = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1])).toString(); return path + (s ? '?' + s : '') }
