/** 改价的核对，前后端共用：把输入框里的字换成售价，并检查毛利。 */
import { normalizeRate } from './cny'

export const micro = (v: string) => BigInt(normalizeRate(v).replace('.', ''))
/** 售价扣掉进货价后至少留 5%，和上架时的要求一致。 */
export function priceIssue(price: string, cost: string | null): string | null {
  if (cost === null) return '网站没有这个规格的进货价'
  if (micro(price) <= micro(cost)) return '售价不高于网站进货价 ' + Number(cost)
  return (micro(price) - micro(cost)) * BigInt(100) < micro(price) * BigInt(5) ? '售价扣掉进货价后，至少要留 5% 毛利' : null
}
/** 没上架的模型可以还没有进货价；在售的必须有。 */
export function readEdit(input: string, cost: string | null, live: boolean): { next: string; issue: null } | { next: null; issue: string } {
  let next: string | null = null
  try { next = normalizeRate(input) } catch { /* 下面统一提示 */ }
  if (next === null || micro(next) <= BigInt(0)) return { next: null, issue: '售价要填大于 0 的数字，最多六位小数' }
  const issue = cost === null && !live ? null : priceIssue(next, cost)
  return issue ? { next: null, issue } : { next, issue: null }
}
