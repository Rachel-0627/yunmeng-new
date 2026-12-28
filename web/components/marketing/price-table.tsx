'use client'
/** 价格页主体（官网和控制台共用）：搜索 + 模型类型 + 厂商 + 模型卡片。分组规则在 lib/pricing/price-groups.ts。 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PublicPrice } from '@/lib/pricing/catalog'
import type { PublicUnitPrice } from '@/lib/pricing/unit-label'
import { MODEL_TYPES, vendorsOf, toPriceModels, typeLabel, type ModelType, type PriceModel } from '@/lib/pricing/price-groups'
import { OFFICIAL_CHECKED, USD_CNY } from '@/lib/pricing/official-prices'
import { PriceSearch } from './price-search'
import { modelAnchor, PriceCards } from './price-cards'

const UNIT_NOTE: Record<ModelType, string> = { text: '单位：元 / 百万 Token', image: '按生成张数计价', video: '按成片时长或条数计价，单位见价格', audio: '按时长或字符数计价，单位见价格' }

/** 滚动时固定栏停的位置：避开页面自带的顶栏。底色和所在页面一致，免得内容从下面透出来。 */
const PLACE = {
  site: '[--stick:64px] [--page:var(--bg)]',
  console: '[--stick:104px] [--page:var(--card)] lg:[--stick:0px]',
}

export function PriceTable({ rows, units = [], place = 'site' }: { rows: PublicPrice[]; units?: PublicUnitPrice[]; place?: keyof typeof PLACE }) {
  const models = useMemo(() => toPriceModels(rows, units), [rows, units])
  const [type, setType] = useState<ModelType>('text'), [picked, setPicked] = useState('')
  /** 切换分类或选中搜索结果后要滚到哪里；id 为空表示回到列表开头 */
  const [goto, setGoto] = useState<{ id: string | null } | null>(null), [flash, setFlash] = useState<string | null>(null)
  const bar = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const tabs = vendorsOf(models, type), tab = tabs.includes(picked) ? picked : tabs[0]
  const shown = models.filter(m => m.type === type && m.vendor === tab)

  useEffect(() => {
    if (!goto || !bar.current) return
    const el = goto.id ? document.getElementById(modelAnchor(goto.id)) : list.current
    if (!el) return
    const top = el.getBoundingClientRect().top - parseFloat(getComputedStyle(bar.current).top) - bar.current.offsetHeight - 12
    if (goto.id || top < 0) window.scrollTo({ top: window.scrollY + top })
  }, [goto])
  useEffect(() => () => clearTimeout(timer.current), [])

  const browse = (t: ModelType, v: string) => { setType(t); setPicked(v); setFlash(null); setGoto({ id: null }) }
  function locate(m: PriceModel) {
    setType(m.type); setPicked(m.vendor); setGoto({ id: m.id }); setFlash(m.id)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setFlash(null), 2500)
  }
  const on = 'bg-accent/10 font-semibold text-accent', off = 'text-fg/75 hover:bg-fg/5 hover:text-fg'
  const count = (v: string) => models.filter(m => m.type === type && m.vendor === v).length

  return (
    <div className={PLACE[place]}>
      <div ref={bar} className="sticky top-[var(--stick)] z-20 -mx-1 border-b border-border bg-[var(--page)] px-1 pt-3">
        <PriceSearch models={models} onPick={locate} />
        <div role="group" aria-label="模型类型" className="mt-2 flex gap-1 md:gap-2">
          {MODEL_TYPES.map(t => (
            <button key={t.key} type="button" aria-pressed={type === t.key} onClick={() => browse(t.key, picked)}
              className={`-mb-px flex-1 whitespace-nowrap border-b-2 px-1 py-2.5 text-[15px] md:flex-none md:px-4 ${type === t.key ? 'border-accent font-semibold text-accent' : 'border-transparent text-fg/75 hover:text-fg'}`}>{t.label}</button>
          ))}
        </div>
        {tabs.length > 0 && (
          <div role="group" aria-label="模型厂商" className="flex gap-1 overflow-x-auto border-t border-border py-1.5 md:hidden">
            {tabs.map(v => <button key={v} type="button" aria-pressed={v === tab} onClick={() => browse(type, v)} className={`shrink-0 rounded-md px-3 py-1.5 text-[14px] ${v === tab ? on : off}`}>{v}</button>)}
          </div>
        )}
      </div>

      <div ref={list} className="mt-4 items-start gap-6 md:flex">
        {tabs.length > 0 && (
          <nav aria-label="模型厂商" className="sticky top-[calc(var(--stick)+122px)] hidden w-36 shrink-0 space-y-0.5 md:block">
            {tabs.map(v => (
              <button key={v} type="button" aria-pressed={v === tab} onClick={() => browse(type, v)} className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[15px] ${v === tab ? on : off}`}>
                {v}<span className="text-[13px] font-normal tabular-nums opacity-70">{count(v)}</span>
              </button>
            ))}
          </nav>
        )}
        <div className="min-w-0 flex-1">
          {shown.length ? (
            <>
              <p className="mb-2 text-[13px] text-muted">{tab} · {shown.length} 个模型 · {UNIT_NOTE[type]}</p>
              <PriceCards models={shown} activeId={flash} />
            </>
          ) : <p className="rounded-lg border border-border bg-bg p-8 text-center text-sm text-muted">暂无已公开价格的{typeLabel(type)}。</p>}
          <p className="mt-4 text-xs text-muted">— 表示不支持或未配置；¥0 表示零价。{models.some(m => m.preview) && '标「价格预览」的模型还不能调用。'}</p>
          <p className="mt-1 text-xs text-muted">「省」和「接近官方价」是和模型厂商官方价相比（接近指便宜不超过 10%、贵不超过 5%），官方价核对于 {OFFICIAL_CHECKED}，美元按 1 美元 = {USD_CNY} 元折算。{type === 'video' && '带参考视频的规格，官方连参考视频一起计费，这里按参考视频是成片一半长来估算。'}</p>
        </div>
      </div>
    </div>
  )
}
