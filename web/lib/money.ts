/** 国内账本：1 元 = 1,000,000 micro CNY；1 分 = 10,000 micro CNY。 */
export const MICRO_PER_CNY = 1_000_000
export const MICRO_PER_FEN = 10_000

export function cnyToMicro(cny: number | string): number {
  const raw = String(cny).trim()
  const match = /^(-?)(\d+)(?:\.(\d{1,6}))?$/.exec(raw)
  if (!match) throw new RangeError('人民币金额须为普通十进制数字，最多六位小数')
  const [, sign, whole, fraction = ''] = match
  const magnitude = Number(whole) * MICRO_PER_CNY + Number(fraction.padEnd(6, '0'))
  if (!Number.isSafeInteger(magnitude)) throw new RangeError('金额超出安全整数范围')
  return sign === '-' ? -magnitude : magnitude
}
function assertMicro(value: number): void {
  if (!Number.isSafeInteger(value)) throw new RangeError('金额必须为安全整数')
}
export function microToCny(micro: number): number { assertMicro(micro); return micro / MICRO_PER_CNY }
export function fenToMicro(fen: number): number { assertMicro(fen); const result = fen * MICRO_PER_FEN; assertMicro(result); return result }
export function microToFen(micro: number): number { assertMicro(micro); if (micro % MICRO_PER_FEN !== 0) throw new RangeError('金额不足整分'); return micro / MICRO_PER_FEN }
export function formatCny(micro: number, opts?: { maxDecimals?: number }): string {
  assertMicro(micro)
  const abs = Math.abs(micro)
  const digits = opts?.maxDecimals ?? (abs > 0 && abs < 10_000 ? 6 : 2)
  return (micro < 0 ? '−' : '') + '¥' + (abs / MICRO_PER_CNY).toFixed(digits)
}
