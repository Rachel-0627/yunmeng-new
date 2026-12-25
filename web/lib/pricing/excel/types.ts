import type { CnyPrices } from '../cny'
export type ExcelRow = { row: number; modelId: string; prices: CnyPrices }
/** 价目表中非 Token 计价（按张/秒/条）的模型：仅提示，不写库。 */
export type SkippedRow = { row: number; modelId: string; section: string; reason: string }
/** 3D：按张/秒/条计价的模型行（规格 → 元/单位）。 */
export type UnitRow = { row: number; modelId: string; name: string; kind: 'image' | 'video' | 'audio' | 'other'; unit: 'image' | 'second' | 'request' | 'kchar'; prices: Record<string, string>; section: string }
export type UnitPreviewRow = UnitRow & { operation: 'new' | 'changed' | 'unchanged' | 'blocked'; before: Record<string, string> | null; expectedVersion: number | null; reason?: string }
export type PreviewRow = ExcelRow & { operation: 'new' | 'changed' | 'unchanged' | 'blocked'; before: CnyPrices | null; expectedVersion: number | null; expectedRowId: string | null; group: string; reason?: string }
export type ImportCounts = { new: number; changed: number; unchanged: number; blocked: number }
export function countRows(rows: PreviewRow[]): ImportCounts {
  const result = { new: 0, changed: 0, unchanged: 0, blocked: 0 }
  for (const row of rows) result[row.operation]++
  return result
}
