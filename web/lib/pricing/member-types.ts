/** 会员价格导入的数据结构（前后端共用，不依赖数据库）。 */
export type MemberRate = { standard: string; agent: string; channel: string | null; standardBps: number; agentBps: number }
export type MemberPriceRow = {
  row: number; modelId: string; variant: string; label: string; unit: string
  kind: 'token' | 'unit'
  /** 网站现在的进货价、表里的进货价 */
  cost: string | null; fileCost: string | null
  /** 导入前的标准价与会员价；没有导入过时 member 为空 */
  before: { standard: string | null; member: MemberRate | null }
  after: MemberRate
  errors: string[]; warnings: string[]
}
export const TOKEN_LABEL: Record<string, string> = { input: '输入', output: '输出', cacheRead: '缓存输入', cacheWrite: '缓存写入' }
