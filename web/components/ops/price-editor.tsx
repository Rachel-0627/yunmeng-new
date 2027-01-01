'use client'
/** 后台「所有模型的价格」：表格里直接改售价，可以一次保存多个模型。 */
import { memo, useCallback, useEffect, useMemo, useState, useTransition } from 'react'
import { savePrices } from '@/app/actions/prices'
import { displayRate } from '@/lib/pricing/catalog'
import { officialTag } from '@/lib/pricing/official-prices'
import { readEdit } from '@/lib/pricing/price-edit'
import type { PriceListRow } from '@/lib/pricing/price-list'
import { OfficialBadge } from '@/components/marketing/official-badge'

const num = 'px-3 py-2.5 text-right tabular-nums', plainButton = 'whitespace-nowrap rounded-lg border border-[var(--border)] px-3 py-1.5 text-[15px] font-medium hover:border-[var(--accent)] disabled:opacity-60'
const KINDS = { all: '全部类型', text: '文本', image: '图像', video: '视频', audio: '音频' } as const, STATES = { all: '全部', live: '在售', draft: '没上架' } as const
const plain = (v: string | null | undefined) => v === null || v === undefined ? '' : displayRate(v).slice(1)
const original = (r: PriceListRow) => plain(r.price)
const keyOf = (r: PriceListRow) => r.modelId + '\n' + r.variant

export function PriceEditor({ rows }: { rows: PriceListRow[] }) {
  const [drafts, setDrafts] = useState<Record<string, string>>({}), [query, setQuery] = useState(''), [kind, setKind] = useState<keyof typeof KINDS>('all'), [state, setState] = useState<keyof typeof STATES>('all')
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null), [busy, start] = useTransition()
  const edit = useCallback((r: PriceListRow, value: string) => {
    setResult(null)
    setDrafts(all => { const { [keyOf(r)]: _old, ...rest } = all; return value.trim() === original(r) ? rest : { ...rest, [keyOf(r)]: value } })
  }, [])
  const changed = useMemo(() => rows.filter(r => drafts[keyOf(r)] !== undefined), [rows, drafts])
  const bad = changed.filter(r => readEdit(drafts[keyOf(r)], r.cost, r.live).issue).length, live = changed.filter(r => r.live).length
  const q = query.trim().toLowerCase()
  const shown = rows.filter(r => (kind === 'all' || r.category === kind) && (state === 'all' || r.live === (state === 'live')) && r.modelId.toLowerCase().includes(q))
  const models = (list: PriceListRow[]) => new Set(list.map(r => r.modelId)).size
  useEffect(() => {
    if (!changed.length) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn); return () => removeEventListener('beforeunload', warn)
  }, [changed.length])
  const save = () => {
    const lines = changed.slice(0, 12).map(r => r.modelId + ' ' + r.item + '：' + (original(r) || '没定价') + ' → ' + drafts[keyOf(r)].trim())
    if (!window.confirm('保存 ' + changed.length + ' 个规格的新价格？' + (live ? '其中 ' + live + ' 个在售，保存后网站马上按新价格收费。' : '这些模型还没上架，不影响现在的收费。') + '\n\n' + lines.join('\n') + (changed.length > 12 ? '\n……' : ''))) return
    start(async () => {
      const r = await savePrices(changed.map(r => ({ modelId: r.modelId, variant: r.variant, seen: r.price, price: drafts[keyOf(r)].trim() }))).catch(() => ({ ok: false, message: '网络出错，没有确认是否保存，请刷新页面看一下' }))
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
    <div className="mt-3 max-h-[75vh] overflow-auto rounded-xl border border-[var(--border)]"><table className="w-full min-w-[640px] text-[15px]">
      <thead className="sticky top-0 z-10 bg-[var(--card)] text-left text-[var(--muted)]"><tr><th className="px-3 py-3 font-medium">模型</th><th className="px-3 py-3 font-medium">计费项</th>{['进货价', '售价'].map(h => <th key={h} className="whitespace-nowrap px-3 py-3 text-right font-medium">{h}</th>)}</tr></thead>
      <tbody>{shown.map((r, i) => <Row key={keyOf(r)} r={r} first={shown[i - 1]?.modelId !== r.modelId} draft={drafts[keyOf(r)]} locked={busy} edit={edit} />)}</tbody>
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
const Row = memo(function Row({ r, first, draft, locked, edit }: { r: PriceListRow; first: boolean; draft?: string; locked: boolean; edit: (r: PriceListRow, value: string) => void }) {
  const value = draft ?? original(r), issue = draft === undefined ? null : readEdit(draft, r.cost, r.live).issue
  return <tr className={'align-top ' + (first ? 'border-t border-[var(--border)]' : '') + (draft === undefined ? '' : ' bg-[var(--accent)]/5')}>
    <td className="px-3 py-2.5 font-medium">{first && <>{r.modelId}{!r.live && <span className="ml-2 inline-block whitespace-nowrap rounded bg-[var(--muted)]/10 px-1.5 py-px text-[12px] font-medium text-[var(--muted)]">没上架</span>}</>}</td>
    <td className="px-3 py-2.5 text-[var(--muted)]">{r.item}{issue && <div role="alert" className="text-sm text-red-600">{issue}</div>}</td>
    <td className={num}>{r.cost === null ? <span className="text-sm text-[var(--muted)]">没填</span> : displayRate(r.cost)}</td>
    <td className="px-3 py-1.5 text-right">
      <input value={value} onChange={e => edit(r, e.target.value)} inputMode="decimal" disabled={locked} aria-invalid={!!issue} aria-label={r.modelId + ' ' + r.item + ' 售价'} placeholder="没定价" className={'w-28 rounded-lg border bg-[var(--bg)] px-2.5 py-1.5 text-right tabular-nums placeholder:text-sm placeholder:text-[var(--muted)] disabled:opacity-70 ' + (issue ? 'border-red-500' : draft === undefined ? 'border-[var(--border)]' : 'border-[var(--accent)]')} />
      <div className="mt-1"><OfficialBadge tag={officialTag(r.modelId, r.variant, value)} /></div>
    </td>
  </tr>
})
