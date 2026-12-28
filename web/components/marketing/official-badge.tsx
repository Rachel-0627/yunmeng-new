import type { OfficialTag } from '@/lib/pricing/official-prices'
const base = 'inline-block whitespace-nowrap rounded px-1.5 py-px text-[12px] leading-snug '
/** 和官方价比的小标签：便宜的标「省 x%」，差不多的标「接近官方价」，更贵或没法比的什么都不显示。 */
export function OfficialBadge({ tag }: { tag: OfficialTag }) {
  if (tag === null) return null
  if (tag === 'near') return <span title="和官方价差不多：便宜不超过 10%，或贵不超过 5%" className={base + 'bg-muted/10 font-medium text-muted'}>接近官方价</span>
  return <span title={'比官方价便宜 ' + tag + '%'} className={base + 'bg-accent/10 font-semibold tabular-nums text-accent'}>省 {tag}%</span>
}
