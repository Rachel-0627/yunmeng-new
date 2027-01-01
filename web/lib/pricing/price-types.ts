/** 改价（导入或手动）的数据结构，前后端共用，不依赖数据库。 */
export type PriceCategory = 'text' | 'image' | 'video' | 'audio' | /** 还没开放的类型 */ 'other'
/** 存进 member_price_batches.rows；取消会员等级以前的旧记录还带着会员价等字段，读的时候忽略。 */
export type PriceRow = {
  row: number; modelId: string; variant: string; label: string; unit: string
  kind: 'token' | 'unit'
  /** 网站现在的进货价、表里的进货价 */
  cost: string | null; fileCost: string | null
  /** 改之前、改之后的售价；没定过价时 before 为空 */
  before: { standard: string | null }
  after: { standard: string }
  errors: string[]; warnings: string[]
}
export const TOKEN_LABEL: Record<string, string> = { input: '输入', output: '输出', cacheRead: '缓存输入', cacheWrite: '缓存写入' }
