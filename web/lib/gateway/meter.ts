/** 国内计费内部入口；公开网关仍停用，1D 前不得接真实上游。 */
import { and, eq, sql } from 'drizzle-orm'
import { db } from '../db'
import { creditLedger, usageDaily, users, apiKeys, models } from '../db/schema'
import { usageCharges, modelPriceHistory } from '../db/schema-price-history'
import { quoteCny, normalizePrices, type PriceSnapshot } from '../pricing/cny'
import type { TokenUsage } from './usage'

export type MeterContext = { userId: string; keyId: string; requestedModel: string }
/** 旧代理入口保留兼容，但严禁旧 USD 计费。 */
export async function recordUsage(_ctx: MeterContext, _usage: TokenUsage, _actualModel?: string): Promise<void> {
  throw new Error('真实网关暂未启用')
}
export type CnyMeterContext = MeterContext & { requestId: string; snapshot: PriceSnapshot }
export async function recordCnyUsage(ctx: CnyMeterContext, usage: TokenUsage) {
  if (ctx.snapshot.modelId !== ctx.requestedModel) throw new Error('计费模型与快照不一致')
  const amount = quoteCny(ctx.snapshot, usage)
  return db.transaction(async tx => {
    // 同一用户串行扣款；真实流式调用前仍需 1D 增加预算预占。
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, ctx.userId)).for('update')
    if (!user) throw new Error('用户不存在')
    const [key] = await tx.select({ id: apiKeys.id }).from(apiKeys).where(and(eq(apiKeys.id, ctx.keyId), eq(apiKeys.userId, ctx.userId)))
    if (!key) throw new Error('Key 与用户不匹配')
    const [existing] = await tx.select().from(usageCharges).where(eq(usageCharges.requestId, ctx.requestId))
    if (existing) {
      if (existing.userId !== ctx.userId || existing.keyId !== ctx.keyId || existing.modelId !== ctx.requestedModel || existing.priceVersion !== ctx.snapshot.version || existing.revenueMicroCny !== amount.revenueMicroCny || existing.costMicroCny !== amount.costMicroCny || (['input','output','cacheRead','cacheWrite'] as const).some(k => existing.tokens[k] !== usage[k])) throw new Error('请求 ID 冲突')
      return { applied: false, ...amount }
    }
    const [history] = await tx.select({ prices: modelPriceHistory.prices, maxPromptTokens: modelPriceHistory.maxPromptTokens }).from(modelPriceHistory)
      .innerJoin(models, eq(models.id, modelPriceHistory.modelRowId))
      .where(and(eq(models.modelId, ctx.requestedModel), eq(modelPriceHistory.version, ctx.snapshot.version))).limit(1)
    if (!history || history.maxPromptTokens !== ctx.snapshot.maxPromptTokens) throw new Error('价格历史不存在或上下文不一致')
    const frozen = normalizePrices(ctx.snapshot.prices)
    const saved = normalizePrices(history.prices)
    if ((['input','output','cacheRead','cacheWrite'] as const).some(k => frozen[k] !== saved[k])) throw new Error('价格快照与历史记录不一致')
    const [balance] = await tx.select({ total: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}), 0)` }).from(creditLedger).where(eq(creditLedger.userId, ctx.userId))
    if (!Number.isSafeInteger(Number(balance.total)) || Number(balance.total) < amount.revenueMicroCny) throw new Error('余额不足')
    await tx.insert(usageCharges).values({ requestId: ctx.requestId, userId: ctx.userId, keyId: ctx.keyId, modelId: ctx.requestedModel, priceVersion: ctx.snapshot.version, snapshot: ctx.snapshot, tokens: usage, ...amount })
    if (amount.revenueMicroCny > 0) await tx.insert(creditLedger).values({ userId: ctx.userId, deltaMicroCny: -amount.revenueMicroCny, type: 'usage', refType: 'request', refId: ctx.requestId, note: ctx.requestedModel })
    const day = new Date().toISOString().slice(0, 10)
    await tx.insert(usageDaily).values({ userId: ctx.userId, day, model: ctx.requestedModel, requests: 1, inputTokens: usage.input, outputTokens: usage.output, cacheReadTokens: usage.cacheRead, cacheWriteTokens: usage.cacheWrite, ...amount }).onConflictDoUpdate({
      target: [usageDaily.userId, usageDaily.day, usageDaily.model],
      set: { requests: sql`${usageDaily.requests} + 1`, inputTokens: sql`${usageDaily.inputTokens} + ${usage.input}`, outputTokens: sql`${usageDaily.outputTokens} + ${usage.output}`, cacheReadTokens: sql`${usageDaily.cacheReadTokens} + ${usage.cacheRead}`, cacheWriteTokens: sql`${usageDaily.cacheWriteTokens} + ${usage.cacheWrite}`, revenueMicroCny: sql`${usageDaily.revenueMicroCny} + ${amount.revenueMicroCny}`, costMicroCny: sql`${usageDaily.costMicroCny} + ${amount.costMicroCny}` }
    })
    return { applied: true, ...amount }
  })
}
