import { and, eq, ne } from 'drizzle-orm'
import { db } from '../db'
import { models, type ModelRow } from '../db/schema-models'
import { modelPriceHistory } from '../db/schema-price-history'
import { normalizePrices, type CnyPrices } from './cny'
import { invalidateModelCache } from './registry'

export function readCnyPrices(row: ModelRow): CnyPrices | null {
  if (row.priceVersion < 1 || row.sellInputCny === null || row.sellOutputCny === null) return null
  return normalizePrices({ input: row.sellInputCny, output: row.sellOutputCny, cacheRead: row.sellCacheReadCny, cacheWrite: row.sellCacheWriteCny })
}
/** 保存草稿，版本比较防止并发覆盖。历史与现价在同一事务提交。在售模型不能存草稿（会被下架），改价走 member-import.ts 的 editMemberPrices。 */
export async function saveCnyDraft(input: { modelRowId: string; expectedVersion: number; prices: CnyPrices; maxPromptTokens: number | null; changedBy: string }) {
  const prices = normalizePrices(input.prices)
  if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 0 || input.expectedVersion >= 2147483647) throw new Error('版本无效')
  if (input.maxPromptTokens !== null && (!Number.isSafeInteger(input.maxPromptTokens) || input.maxPromptTokens < 1 || input.maxPromptTokens > 10000000)) throw new Error('上下文上限无效')
  if (!input.changedBy.trim()) throw new Error('缺少操作者')
  const version = input.expectedVersion + 1
  await db.transaction(async tx => {
    const [current] = await tx.select().from(models).where(eq(models.id, input.modelRowId)).limit(1)
    if (!current || (input.maxPromptTokens !== null && input.maxPromptTokens > current.contextWindow)) throw new Error('模型不存在或上下文上限超过模型限制')
    if (current.status === 'active') throw new Error('在售模型不能在这里改，保存会让它下架。请到「会员价格」页改价')
    const [updated] = await tx.update(models).set({
      sellInputCny: prices.input, sellOutputCny: prices.output, sellCacheReadCny: prices.cacheRead,
      sellCacheWriteCny: prices.cacheWrite, priceVersion: version, maxPricedPromptTokens: input.maxPromptTokens,
      status: 'disabled', updatedAt: new Date(),
    }).where(and(eq(models.id, input.modelRowId), eq(models.priceVersion, input.expectedVersion), ne(models.status, 'active'))).returning({ id: models.id })
    if (!updated) throw new Error('价格版本已变化，请刷新重试')
    await tx.insert(modelPriceHistory).values({ modelRowId: updated.id, version, prices, maxPromptTokens: input.maxPromptTokens, changedBy: input.changedBy })
  })
  invalidateModelCache()
  return version
}
