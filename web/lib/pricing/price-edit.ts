/** 后台手动改价的核对，前后端共用：把输入框里的字换成价格，并检查三档顺序和进货价。 */
import { normalizeRate } from './cny'
import type { MemberRate } from './member-types'

export type PriceInput = { standard: string; /** 空 = 同标准价 */ agent: string; /** 空 = 没有企业价，按高级价收 */ channel: string }
export type EditedPrice = Pick<MemberRate, 'standard' | 'agent' | 'channel'>
export const micro = (v: string) => BigInt(normalizeRate(v).replace('.', ''))
/** 三档价格的先后顺序，以及会员价不能低于进货价。 */
export function priceIssues(p: EditedPrice, cost: string | null): string[] {
  const out: string[] = []
  if (micro(p.agent) > micro(p.standard)) out.push('高级价高于标准价')
  if (p.channel && micro(p.channel) > micro(p.agent)) out.push('企业价高于高级价')
  if (cost === null) out.push('网站没有这个规格的进货价')
  else if (micro(p.channel ?? p.agent) <= micro(cost)) out.push('会员价不高于网站进货价 ' + Number(cost))
  return out
}
/** 没上架的模型可以还没有进货价，这时只核对三档顺序；在售的必须有。 */
export function readEdit(input: PriceInput, cost: string | null, live: boolean): { next: EditedPrice; issue: null } | { next: null; issue: string } {
  const bad = (issue: string) => ({ next: null, issue })
  const read = (v: string) => { try { const r = normalizeRate(v); return micro(r) > BigInt(0) ? r : null } catch { return null } }
  const standard = read(input.standard), agent = input.agent.trim() ? read(input.agent) : standard, channel = input.channel.trim() ? read(input.channel) : null
  for (const [name, v] of [['标准价', standard], ['高级价', agent]] as const) if (v === null) return bad(name + '要填大于 0 的数字，最多六位小数')
  if (input.channel.trim() && channel === null) return bad('企业价要填大于 0 的数字，最多六位小数')
  const next = { standard: standard!, agent: agent!, channel }
  const [issue] = priceIssues(next, cost === null && !live ? '0' : cost); if (issue) return bad(issue)
  if (cost !== null && Number(next.standard) * 0.95 < Number(cost)) return bad('标准价扣掉进货价后，至少要留 5% 毛利')
  return { next, issue: null }
}
