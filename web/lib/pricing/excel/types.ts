import type { CnyPrices } from '../cny'
export type ExcelRow = { row: number; modelId: string; prices: CnyPrices }
export type PreviewRow = ExcelRow & { operation: 'new' | 'changed' | 'unchanged' | 'blocked'; before: CnyPrices | null; expectedVersion: number | null; expectedRowId: string | null; group: string; reason?: string }
export type ImportCounts = { new: number; changed: number; unchanged: number; blocked: number }
export function countRows(rows: PreviewRow[]): ImportCounts {
  const result = { new: 0, changed: 0, unchanged: 0, blocked: 0 }
  for (const row of rows) result[row.operation]++
  return result
}
