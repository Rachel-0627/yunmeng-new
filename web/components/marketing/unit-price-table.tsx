/** 公开价格页：按张 / 按秒计费的在售模型。 */
import { displayRate } from '@/lib/pricing/catalog'
import { unitLabel, type PublicUnitPrice } from '@/lib/pricing/unit-catalog'

export function UnitPriceTable({ rows }: { rows: PublicUnitPrice[] }) {
  if (!rows.length) return null
  return (
    <div className="space-y-3">
      <h2 className="text-xl font-semibold">生图与视频</h2>
      <p className="text-sm text-muted">按生成数量计价，单位：人民币元。</p>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-card text-muted text-left"><tr>{['模型', '规格', '价格', '状态'].map(h => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody>{rows.flatMap(r => Object.entries(r.prices).map(([variant, rate], i) => (
            <tr key={r.modelId + variant} className="border-t border-border">
              <td className="px-4 py-4">{i === 0 && <><div className="font-semibold">{r.displayName || r.modelId}</div><div className="text-xs text-muted">{r.modelId} · {r.kind === 'video' ? '视频' : '生图'}</div></>}</td>
              <td className="px-4 py-4">{variant}</td>
              <td className="px-4 py-4 font-mono tabular-nums">{displayRate(rate)} / {unitLabel(r.unit)}</td>
              <td className="px-4 py-4 text-xs"><span className="text-accent font-medium">在售</span></td>
            </tr>
          )))}</tbody>
        </table>
      </div>
    </div>
  )
}
