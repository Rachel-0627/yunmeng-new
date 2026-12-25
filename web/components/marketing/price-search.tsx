'use client'
/** 价格页搜索框：结果在下拉框里列出，不动下面的分类浏览；选中后由外层切换分类并定位。 */
import { useRef, useState } from 'react'
import { displayRate } from '@/lib/pricing/catalog'
import { searchModels, typeLabel, type PriceModel } from '@/lib/pricing/price-groups'

function summary(m: PriceModel): string {
  if (m.token) return `输入 ${displayRate(m.token.input)} · 输出 ${displayRate(m.token.output)} / 百万 Token`
  const s = m.spec!
  return s.rows.flatMap(r => r.prices.map((p, i) => p === null ? '' : `${[r.label, s.columns[i]].filter(Boolean).join(' ')} ${displayRate(p)}`.trim())).filter(Boolean).join(' · ') + ` / ${s.unit}`
}

export function PriceSearch({ models, onPick }: { models: PriceModel[]; onPick: (m: PriceModel) => void }) {
  const [q, setQ] = useState(''), [open, setOpen] = useState(false), [cursor, setCursor] = useState(0)
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLUListElement>(null)
  const results = searchModels(models, q), show = open && q.trim() !== ''
  const move = (i: number) => { setCursor(i); list.current?.children[i]?.scrollIntoView({ block: 'nearest' }) }
  const pick = (m: PriceModel) => { setOpen(false); input.current?.blur(); onPick(m) }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') setOpen(false)
    if (!show || !results.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); move((cursor + 1) % results.length) }
    if (e.key === 'ArrowUp') { e.preventDefault(); move((cursor - 1 + results.length) % results.length) }
    if (e.key === 'Enter') { e.preventDefault(); pick(results[cursor]) }
  }
  return (
    <div className="relative w-full md:w-[400px]" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
      <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-3 h-4 w-4 fill-none stroke-muted stroke-2 [stroke-linecap:round]"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
      <input
        ref={input} value={q} placeholder="搜索模型名称或 ID" autoComplete="off" spellCheck={false}
        role="combobox" aria-label="搜索模型" aria-expanded={show} aria-controls="price-search-results" aria-autocomplete="list"
        aria-activedescendant={show && results.length ? `price-result-${cursor}` : undefined}
        onChange={e => { setQ(e.target.value); setCursor(0); setOpen(true); if (list.current) list.current.scrollTop = 0 }} onFocus={() => setOpen(true)} onKeyDown={onKeyDown}
        className="h-10 w-full rounded-lg border border-border bg-bg pl-9 pr-10 text-[16px] outline-none placeholder:text-muted focus:border-accent md:text-[15px]"
      />
      {q && <button type="button" aria-label="清空搜索" onClick={() => { setQ(''); setCursor(0); input.current?.focus() }} className="absolute right-0 top-0 h-10 w-10 text-lg leading-none text-muted hover:text-fg">×</button>}
      {show && (
        <div className="absolute left-0 top-11 z-10 w-full overflow-hidden rounded-lg border border-border bg-bg shadow-lg md:w-[520px]">
          {results.length ? (
            <ul ref={list} id="price-search-results" role="listbox" aria-label="搜索结果" className="max-h-[min(60vh,420px)] overflow-y-auto p-1">
              {results.map((m, i) => (
                <li
                  key={m.type + m.id} id={`price-result-${i}`} role="option" aria-selected={i === cursor}
                  onMouseDown={e => e.preventDefault()} onClick={() => pick(m)} onMouseEnter={() => setCursor(i)}
                  className={`cursor-pointer rounded-md px-3 py-2 ${i === cursor ? 'bg-accent/10' : ''}`}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-[15px] font-semibold">{m.name}</span>
                    <span className="shrink-0 text-[13px] text-muted">{m.vendor} · {typeLabel(m.type)}</span>
                  </div>
                  <div className="truncate text-[13px] text-muted">{m.id}</div>
                  <div className="text-[13px] tabular-nums">{summary(m)}</div>
                </li>
              ))}
            </ul>
          ) : <p className="px-4 py-5 text-center text-sm text-muted">没有找到「{q.trim()}」相关的模型。</p>}
        </div>
      )}
    </div>
  )
}
