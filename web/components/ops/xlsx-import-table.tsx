/** 导入预览表:每个模型一行,标出新增/改价/不变/拦下、渠道状态和提醒 */
import type { Preview, PreviewItem } from '@/lib/pricing/xlsx-import/diff'
import type { TokenPrices } from '@/lib/pricing/types'

const KIND: Record<PreviewItem['kind'], { label: string; cls: string }> = {
  new: { label: '新增', cls: 'text-[var(--accent)]' },
  update: { label: '改价', cls: 'text-amber-500' },
  same: { label: '不变', cls: 'text-[var(--muted)]' },
  blocked: { label: '拦下', cls: 'text-red-500' },
}
const CHANNEL: Record<PreviewItem['channel'], { label: string; cls: string }> = {
  ok: { label: '有', cls: 'text-[var(--accent)]' },
  missing: { label: '没有', cls: 'text-red-500' },
  unknown: { label: '无法检查', cls: 'text-[var(--muted)]' },
}
const FIELDS: (keyof TokenPrices)[] = ['input', 'output', 'cacheRead', 'cacheWrite']

function PriceCell({ next, old, k }: { next: TokenPrices; old: TokenPrices | null; k: keyof TokenPrices }) {
  const changed = old != null && old[k] !== next[k]
  return (
    <td className="px-3 py-2 text-right tabular-nums">
      {changed && <div className="text-xs text-[var(--muted)] line-through">¥{old[k]}</div>}
      <div className={changed ? 'text-amber-500' : ''}>¥{next[k]}</div>
    </td>
  )
}

export function ImportPreviewTable({ preview }: { preview: Preview }) {
  const count = (k: PreviewItem['kind']) => preview.items.filter((i) => i.kind === k).length
  return (
    <div>
      <p className="text-sm">
        共 {preview.items.length} 个模型:新增 {count('new')} · 改价 {count('update')} · 不变 {count('same')} ·{' '}
        <span className="text-red-500">拦下 {count('blocked')}</span>
      </p>
      <div className="mt-3 overflow-x-auto rounded-lg border border-[var(--border)]">
        <table className="w-full min-w-[980px] text-sm">
          <thead className="bg-[var(--card)] text-left text-xs text-[var(--muted)]">
            <tr>
              <th className="px-3 py-2 font-medium">行</th>
              <th className="px-3 py-2 font-medium">模型</th>
              <th className="px-3 py-2 font-medium">分组</th>
              <th className="px-3 py-2 font-medium">结果</th>
              <th className="px-3 py-2 text-right font-medium">输入</th>
              <th className="px-3 py-2 text-right font-medium">输出</th>
              <th className="px-3 py-2 text-right font-medium">缓存读</th>
              <th className="px-3 py-2 text-right font-medium">缓存写</th>
              <th className="px-3 py-2 text-right font-medium">最坏毛利</th>
              <th className="px-3 py-2 font-medium">new-api 渠道</th>
              <th className="px-3 py-2 font-medium">提醒</th>
            </tr>
          </thead>
          <tbody>
            {preview.items.map((i) => (
              <tr key={i.modelId} className="border-t border-[var(--border)] align-top">
                <td className="px-3 py-2 text-[var(--muted)]">{i.line}</td>
                <td className="px-3 py-2 font-mono">{i.modelId}</td>
                <td className="px-3 py-2">{i.group || '—'}</td>
                <td className={`px-3 py-2 ${KIND[i.kind].cls}`}>{KIND[i.kind].label}</td>
                {FIELDS.map((k) => <PriceCell key={k} next={i.next} old={i.old} k={k} />)}
                <td className="px-3 py-2 text-right tabular-nums">
                  {i.worstMarginPct == null ? '—' : `${i.worstMarginPct.toFixed(1)}%`}
                </td>
                <td className={`px-3 py-2 ${CHANNEL[i.channel].cls}`}>{CHANNEL[i.channel].label}</td>
                <td className="px-3 py-2 text-xs leading-5 text-[var(--muted)]">
                  {i.notes.map((n) => <div key={n}>{n}</div>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
