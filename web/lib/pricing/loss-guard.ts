/** 国内站上架必须等待 1D；旧倍率护栏不得授权上架。 */
import type { ModelRow } from '../db/schema-models'
export const MIN_WORST_MARGIN_PCT = 5
export function effectiveRatio(row: ModelRow, groupRatio: number | undefined, fallback: number): number {
  return row.ratioOverride ?? groupRatio ?? fallback
}
export function lossCheck(_row: ModelRow, _groupRatio?: number): string {
  return '1D 人民币成本和渠道验证未完成，禁止上架'
}
