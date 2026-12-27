/** 「比官方便宜多少」的小标签；没有便宜（或没有官方价可比）时什么都不显示。 */
export function SavedBadge({ pct }: { pct: number | null }) {
  if (pct === null) return null
  return <span title={'比官方价便宜 ' + pct + '%'} className="inline-block whitespace-nowrap rounded bg-accent/10 px-1.5 py-px text-[12px] font-semibold leading-snug tabular-nums text-accent">省 {pct}%</span>
}
