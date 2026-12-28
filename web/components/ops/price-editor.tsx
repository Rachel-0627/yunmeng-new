'use client'
/** 后台「所有模型的价格」：表格里直接改三档价格，佣金比例跟着新价格实时重算（服务端保存时会再算一遍），可以一次保存多个模型。 */
import { memo, useCallback, useEffect, useMemo, useState, useTransition } from 'react'
import { savePrices } from '@/app/actions/member-prices'
import { formatCny } from '@/lib/money'
import { commissionBps, type CommissionRules } from '@/lib/partner/commission-rate'
import { displayRate } from '@/lib/pricing/catalog'
import { officialTag } from '@/lib/pricing/official-prices'
import { readEdit, type PriceInput } from '@/lib/pricing/price-edit'
import type { TierRow } from '@/lib/pricing/tier-view'
import { OfficialBadge } from '@/components/marketing/official-badge'

const num = 'px-3 py-2.5 text-right tabular-nums', plainButton = 'whitespace-nowrap rounded-lg border border-[var(--border)] px-3 py-1.5 text-[15px] font-medium hover:border-[var(--accent)] disabled:opacity-60'
const FIELDS = [['standard', '标准会员价'], ['agent', '高级会员价'], ['channel', '企业合作价']] as const
const KINDS = { all: '全部类型', text: '文本', image: '图像', video: '视频', audio: '音频' } as const, STATES = { all: '全部', live: '在售', draft: '没上架' } as const
type Draft = PriceInput & { /** 价格没动，只是重算佣金 */ again?: boolean }
const plain = (v: string | null | undefined) => v === null || v === undefined ? '' : displayRate(v).slice(1)
const original = (r: TierRow): Draft => ({ standard: plain(r.standard), agent: plain(r.member?.agent), channel: plain(r.member?.channel) })
const keyOf = (r: TierRow) => r.modelId + '\n' + r.variant
const isChanged = (r: TierRow, d: Draft) => { const o = original(r); return !!d.again || FIELDS.some(([k]) => d[k].trim() !== o[k]) }
type Bps = { standardBps: number; agentBps: number }
const rateOf = (r: TierRow, standard: string, agent: string, fee: number, rules: CommissionRules): Bps | null => r.cost === null ? null : commissionBps({ category: r.category, variant: r.variant, standard: Number(standard), agent: Number(agent), cost: Number(r.cost), feeBps: fee }, rules)

export function PriceEditor({ rows, fee, rules }: { rows: TierRow[]; fee: number; /** 没配置时不能改价 */ rules: CommissionRules | null }) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({}), [query, setQuery] = useState(''), [kind, setKind] = useState<keyof typeof KINDS>('all'), [state, setState] = useState<keyof typeof STATES>('all')
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null), [busy, start] = useTransition()
  const edit = useCallback((r: TierRow, patch: Partial<Draft>) => {
    setResult(null)
    setDrafts(all => { const { [keyOf(r)]: old, ...rest } = all, next = { ...(old ?? original(r)), ...patch }; return isChanged(r, next) ? { ...rest, [keyOf(r)]: next } : rest })
  }, [])
  const changed = useMemo(() => rows.filter(r => drafts[keyOf(r)]), [rows, drafts])
  const bad = changed.filter(r => readEdit(drafts[keyOf(r)], r.cost, r.live).issue).length, live = changed.filter(r => r.live).length
  const q = query.trim().toLowerCase()
  const shown = rows.filter(r => (kind === 'all' || r.category === kind) && (state === 'all' || r.live === (state === 'live')) && r.modelId.toLowerCase().includes(q))
  const models = (list: TierRow[]) => new Set(list.map(r => r.modelId)).size
  useEffect(() => {
    if (!changed.length) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn); return () => removeEventListener('beforeunload', warn)
  }, [changed.length])
  const save = () => {
    const lines = changed.slice(0, 12).map(r => { const d = drafts[keyOf(r)]; return r.modelId + ' ' + r.item + '：标准 ' + d.standard + '，高级 ' + (d.agent.trim() || '同标准价') + '，企业 ' + (d.channel.trim() || '同高级价') })
    if (!window.confirm('保存 ' + changed.length + ' 个规格的新价格？' + (live ? '其中 ' + live + ' 个在售，保存后网站马上按新价格收费。' : '这些模型还没上架，不影响现在的收费。') + '\n\n' + lines.join('\n') + (changed.length > 12 ? '\n……' : ''))) return
    start(async () => {
      const r = await savePrices(changed.map(r => { const { standard, agent, channel } = drafts[keyOf(r)]; return { modelId: r.modelId, variant: r.variant, seen: { standard: r.standard, agent: r.member?.agent ?? null, channel: r.member?.channel ?? null }, standard: standard.trim(), agent: agent.trim(), channel: channel.trim() } })).catch(() => ({ ok: false, message: '网络出错，没有确认是否保存，请刷新页面看一下' }))
      setResult(r); if (r.ok) setDrafts({})
    })
  }
  const select = 'rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[15px]'
  return <div className={changed.length || result ? 'pb-24' : ''}>
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索模型 ID" aria-label="搜索模型 ID" className={select + ' w-60'} />
      <select value={kind} onChange={e => setKind(e.target.value as keyof typeof KINDS)} aria-label="模型类型" className={select}>{Object.entries(KINDS).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select>
      <div className="flex gap-2">{(Object.keys(STATES) as (keyof typeof STATES)[]).map(k => <button key={k} type="button" aria-pressed={state === k} onClick={() => setState(k)} className={plainButton + (state === k ? ' border-[var(--accent)] text-[var(--accent)]' : '')}>{STATES[k]} {models(k === 'all' ? rows : rows.filter(r => r.live === (k === 'live')))}</button>)}</div>
      <span className="text-sm text-[var(--muted)]">显示 {models(shown)} 个模型、{shown.length} 个规格</span>
    </div>
    <div className="mt-3 max-h-[75vh] overflow-auto rounded-xl border border-[var(--border)]"><table className="w-full min-w-[1080px] text-[15px]">
      <thead className="sticky top-0 z-10 bg-[var(--card)] text-left text-[var(--muted)]"><tr><th className="px-3 py-3 font-medium">模型</th><th className="px-3 py-3 font-medium">计费项</th>{['进货价', '标准会员', '高级会员', '企业合作（渠道）', '标准会员佣金', '高级会员佣金'].map(h => <th key={h} className="whitespace-nowrap px-3 py-3 text-right font-medium">{h}</th>)}</tr></thead>
      <tbody>{shown.map((r, i) => <Row key={keyOf(r)} r={r} first={shown[i - 1]?.modelId !== r.modelId} draft={drafts[keyOf(r)]} fee={fee} rules={rules} locked={busy || !rules} edit={edit} />)}</tbody>
    </table>{shown.length === 0 && <p className="px-4 py-8 text-center text-[var(--muted)]">没有符合的模型</p>}</div>
    {(changed.length > 0 || result) && <div className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--border)] bg-[var(--card)] shadow-[0_-4px_16px_rgba(0,0,0,0.08)]"><div className="mx-auto flex max-w-6xl flex-wrap items-center justify-end gap-3 px-5 py-3 text-[15px]">
      {result && <span role={result.ok ? 'status' : 'alert'} className={'mr-auto font-medium ' + (result.ok ? 'text-[var(--accent)]' : 'text-red-600')}>{result.message}</span>}
      {changed.length > 0 ? <>
        <span className={bad ? 'text-red-600' : 'text-[var(--muted)]'}>{bad ? bad + ' 个规格填得不对，看表里的红字' : '改了 ' + models(changed) + ' 个模型、' + changed.length + ' 个规格，还没保存'}</span>
        <button type="button" disabled={busy} onClick={() => { setDrafts({}); setResult(null) }} className={plainButton}>放弃修改</button>
        <button type="button" disabled={busy || bad > 0} onClick={save} className="rounded-lg bg-[var(--accent)] px-4 py-2 font-medium text-white disabled:opacity-50 dark:text-black">{busy ? '保存中…' : '保存 ' + changed.length + ' 个规格'}</button>
      </> : <button type="button" onClick={() => setResult(null)} className={plainButton}>知道了</button>}
    </div></div>}
  </div>
}
const Row = memo(function Row({ r, first, draft, fee, rules, locked, edit }: { r: TierRow; first: boolean; draft?: Draft; fee: number; rules: CommissionRules | null; locked: boolean; edit: (r: TierRow, patch: Partial<Draft>) => void }) {
  const d = draft ?? original(r), saved = r.member, check = draft ? readEdit(d, r.cost, r.live) : null
  const fresh = draft && rules && check?.next ? rateOf(r, check.next.standard, check.next.agent, fee, rules) : null, bps = draft ? fresh : saved
  // 没进货价时定的会员价没有佣金比例，有了进货价以后提示重算
  const unrated = !draft && rules && saved && r.standard && !saved.standardBps && !saved.agentBps && (rateOf(r, r.standard, saved.agent, fee, rules)?.agentBps ?? 0) > 0
  return <tr className={'align-top ' + (first ? 'border-t border-[var(--border)]' : '') + (draft ? ' bg-[var(--accent)]/5' : '')}>
    <td className="px-3 py-2.5 font-medium">{first && <>{r.modelId}{!r.live && <span className="ml-2 inline-block whitespace-nowrap rounded bg-[var(--muted)]/10 px-1.5 py-px text-[12px] font-medium text-[var(--muted)]">没上架</span>}</>}</td>
    <td className="px-3 py-2.5 text-[var(--muted)]">{r.item}{r.stale && !draft && <div className="text-sm text-amber-800 dark:text-amber-300">设好会员价后又单独改过标准价</div>}{check?.issue && <div role="alert" className="text-sm text-red-600">{check.issue}</div>}</td>
    <td className={num}>{r.cost === null ? <span className="text-sm text-[var(--muted)]">没填</span> : displayRate(r.cost)}</td>
    {FIELDS.map(([k, name]) => <td key={k} className="px-3 py-1.5 text-right">
      <input value={d[k]} onChange={e => edit(r, { [k]: e.target.value })} inputMode="decimal" disabled={locked} aria-invalid={!!check?.issue} aria-label={r.modelId + ' ' + r.item + ' ' + name} placeholder={k === 'agent' ? '同标准价' : k === 'channel' ? '同高级价' : '没定价'} className={'w-28 rounded-lg border bg-[var(--bg)] px-2.5 py-1.5 text-right tabular-nums placeholder:text-sm placeholder:text-[var(--muted)] disabled:opacity-70 ' + (check?.issue ? 'border-red-500' : draft && d[k].trim() !== original(r)[k] ? 'border-[var(--accent)]' : 'border-[var(--border)]')} />
      {k === 'standard' && <div className="mt-1"><OfficialBadge tag={officialTag(r.modelId, r.variant, d.standard)} /></div>}
    </td>)}
    {(['standardBps', 'agentBps'] as const).map(k => <td key={k} className={num}>
      {bps && r.cost !== null ? <Commission standard={draft ? d.standard : r.standard ?? '0'} cost={r.cost} bps={bps[k]} fee={fee} was={draft && fresh ? saved?.[k] ?? null : undefined} /> : r.cost === null && (draft || saved) ? <span className="text-sm text-[var(--muted)]">填了进货价才能算</span> : '—'}
      {unrated && k === 'agentBps' && <button type="button" disabled={locked} onClick={() => edit(r, { again: true })} className="mt-1 block w-full text-right text-sm text-amber-800 underline dark:text-amber-300">佣金还没算，点这里重算</button>}
    </td>)}
  </tr>
})
function Commission({ standard, cost, bps, fee, was }: { standard: string; cost: string; bps: number; fee: number; was?: number | null }) {
  const profit = Number(standard) * (1 - fee / 10_000) - Number(cost)
  return <span className="whitespace-nowrap">{bps / 100}%（{formatCny(Math.max(0, Math.floor(profit * bps * 100)))}）{was !== undefined && was !== bps && <span className="block text-sm text-amber-800 dark:text-amber-300">{was === null ? '原来没有' : '原来 ' + was / 100 + '%'}</span>}</span>
}
