/**
 * 后台手动改价时，按新价格重新算佣金比例。纯函数，前后端共用。
 * 公式和价格表「定价规则」一致：高级比例取三者最小——
 *   ① 起点 + 斜率 × 标准价净利率；② 可分配佣金上限 ÷ 利润；③ 高级会员让利比例的一部分（防止自己邀请自己套利）。
 * 低于最低比例就不给佣金；标准比例 = 高级比例 ×（基数 + 斜率 × 净利率）。都向下取整到 1%。
 * 参数是经营数据，仓库公开，所以不写在代码里：放服务器环境变量 YUNMENG_COMMISSION_RULES（JSON，结构见下面的 schema）。
 * 价格表里改了参数，这个变量要一起改。
 */
import { z } from 'zod'
/** other：还没开放的类型，不算佣金 */
export type PriceCategory = 'text' | 'image' | 'video' | 'audio' | 'other'
const n = z.number().min(-1).max(1), byCategory = z.object({ text: n, image: n, video: n, audio: n })
const schema = z.object({
  /** ① 起点、斜率 */ start: n, slope: n,
  /** ② 最多分出去多少；付完佣金后平台至少留的净利率 */ share: n, guard: byCategory,
  /** ③ 不超过让利的多少；让利基数、规格微调、随加价倍数递减 */ selfInvite: n, discount: byCategory, discountBySpec: z.record(z.string(), n), discountSlope: n,
  /** 低于这个就不给佣金 */ min: n,
  /** 标准比例 = 高级比例 ×（基数 + 斜率 × 净利率） */ standardBase: n, standardSlope: n,
})
export type CommissionRules = z.infer<typeof schema>
/** 只在服务端调用。没配置或写错都返回 null，后台就不让手动改价。 */
export function commissionRules(raw = process.env.YUNMENG_COMMISSION_RULES): CommissionRules | null {
  try { return schema.parse(JSON.parse(raw ?? '')) } catch { return null }
}
/** 售价向上取整会让实际让利比公式略小，容许这么多 */
const ROUNDING = 0.005
const floorPct = (x: number) => Math.floor(x * 100 + 1e-9)

export function commissionBps(p: { category: PriceCategory; variant: string; standard: number; agent: number; cost: number; feeBps: number }, r: CommissionRules): { standardBps: number; agentBps: number } {
  const none = { standardBps: 0, agentBps: 0 }, fee = p.feeBps / 10_000
  if (p.category === 'other') return none
  const margin = 1 - fee - p.cost / p.standard, breakEven = p.cost / (1 - fee)
  if (!(p.standard > 0) || !(margin > 0) || !(p.cost > 0)) return none
  const planned = r.discount[p.category] + (r.discountBySpec[p.variant.replace(/\s*有参考$/, '')] ?? 0) - r.discountSlope * Math.log(p.standard / breakEven)
  const actual = (p.standard - p.agent) / (p.standard - breakEven)
  const agent = floorPct(Math.min(r.start + r.slope * margin, r.share * Math.max(0, margin - r.guard[p.category]) / margin, r.selfInvite * Math.min(planned, actual + ROUNDING)))
  if (agent < r.min * 100) return none
  return { agentBps: agent * 100, standardBps: floorPct(agent / 100 * (r.standardBase + r.standardSlope * margin)) * 100 }
}
