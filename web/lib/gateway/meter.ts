/** 国内计费内部入口；公开网关仍停用，1D 前不得接真实上游。 */
import { and, eq, sql, inArray } from 'drizzle-orm'
import { db } from '../db'
import { creditLedger, usageDaily, users, apiKeys, models, requestBudgets, budgetReviews } from '../db/schema'
import { usageCharges, modelPriceHistory } from '../db/schema-price-history'
import { quoteCny, chargeMicroCny, normalizePrices, type PriceSnapshot } from '../pricing/cny'
import { recordCommission, type ChargeItem } from '../partner/commission'
import { heldStates, sameSnapshot } from './budget'
import { assertReviewable,validateReviewProof,type ReviewProof } from './review-policy'
import type { TokenUsage } from './usage'

/**
 * 每类 Token 的收入与成本，算佣金用。GPT 超长请求上游整单加价（输入和缓存 2 倍、输出 1.5 倍），
 * 账面成本不含这部分，这里按真实成本算，避免多发佣金。
 */
export function chargeItems(snapshot: PriceSnapshot, usage: TokenUsage, long: boolean): ChargeItem[] {
  const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  return (['input', 'cacheRead', 'cacheWrite', 'output'] as const).filter(k => usage[k] > 0).map(k => {
    const only = { ...zero, [k]: usage[k] }, cost = chargeMicroCny(snapshot.cost, only)
    return { item: k, qty: usage[k], revenue: chargeMicroCny(snapshot.prices, only), cost: long ? Math.ceil(cost * (k === 'output' ? 1.5 : 2)) : cost }
  })
}

export type MeterContext = { userId: string; keyId: string; requestedModel: string }
/** 旧代理入口保留兼容，但严禁旧 USD 计费。 */
export async function recordUsage(_ctx: MeterContext, _usage: TokenUsage, _actualModel?: string): Promise<void> {
  throw new Error('真实网关暂未启用')
}
export type CnyMeterContext = MeterContext & { requestId: string; snapshot: PriceSnapshot; requireBudget?: boolean; /** 由请求字节推导的输入上界；给出时，GPT 超过计价上限但不超过它的真实请求也按实际用量结算 */ inputBound?: number; reconciliation?:ReviewProof }
export async function recordCnyUsage(ctx: CnyMeterContext, usage: TokenUsage) {
  if (ctx.snapshot.modelId !== ctx.requestedModel) throw new Error('计费模型与快照不一致')
  const proof=ctx.reconciliation
  if(proof)validateReviewProof(proof)
  // GPT 超长请求：上游已处理且用量可信，按现价照常结算（长档成本约翻倍，售价仍覆盖）。人工核实的真实请求同样可以。
  const prompt = usage.input + usage.cacheRead + usage.cacheWrite, limit = ctx.snapshot.maxPromptTokens
  const long = limit !== null && prompt > limit && ctx.requestedModel.startsWith('gpt-') && (!!proof || (ctx.inputBound !== undefined && prompt <= ctx.inputBound))
  const amount = long ? { revenueMicroCny: chargeMicroCny(ctx.snapshot.prices, usage), costMicroCny: chargeMicroCny(ctx.snapshot.cost, usage) } : quoteCny(ctx.snapshot, usage)
  return db.transaction(async tx => {
    // 同一用户串行扣款；真实流式调用前仍需 1D 增加预算预占。
    const [user] = await tx.select({ id: users.id, priceTier: users.priceTier, invitedBy: users.invitedBy, referralStatus: users.referralStatus }).from(users).where(eq(users.id, ctx.userId)).for('update')
    if (!user) throw new Error('用户不存在')
    const [key] = await tx.select({ id: apiKeys.id }).from(apiKeys).where(and(eq(apiKeys.id, ctx.keyId), eq(apiKeys.userId, ctx.userId)))
    if (!key) throw new Error('Key 与用户不匹配')
    const [existing] = await tx.select().from(usageCharges).where(eq(usageCharges.requestId, ctx.requestId))
    if (existing) {
      if(proof)throw new Error('请求已结算，不可重复人工裁决')
      if (existing.userId !== ctx.userId || existing.keyId !== ctx.keyId || existing.modelId !== ctx.requestedModel || existing.priceVersion !== ctx.snapshot.version || existing.revenueMicroCny !== amount.revenueMicroCny || existing.costMicroCny !== amount.costMicroCny || !sameSnapshot(existing.snapshot,ctx.snapshot) || (['input','output','cacheRead','cacheWrite'] as const).some(k => existing.tokens[k] !== usage[k])) throw new Error('请求 ID 冲突')
      return { applied: false, ...amount }
    }
    const [budget] = await tx.select().from(requestBudgets).where(eq(requestBudgets.requestId,ctx.requestId)).for('update')
    if(proof){
      if(!budget)throw new Error('预算不存在')
      const [actor]=await tx.select({id:users.id}).from(users).where(and(eq(users.id,proof.actorId),eq(users.role,'admin'),eq(users.status,'active')))
      if(!actor)throw new Error('未授权')
      assertReviewable(budget)
    }
    if(long&&budget?.route?.mode!=='real')throw new Error('上下文超出已验证价格范围或尚未配置')
    if(ctx.requireBudget&&!budget)throw new Error('缺少请求预算')
    if(budget){
      if(budget.route&&!budget.dispatchedAt)throw new Error('绑定请求尚未认领派发')
      if(budget.userId!==ctx.userId||budget.keyId!==ctx.keyId||!sameSnapshot(budget.snapshot,ctx.snapshot)||!heldStates.includes(budget.status))throw new Error('预算状态或快照不一致')
      // 真实线路转对账多半正是因为上游实际用量超过预占：管理员凭证核实后按实际用量结算，不再受预占上限约束。
      const manualReal=!!proof&&budget.route?.mode==='real'
      if(!manualReal&&(usage.output>budget.maxOutput||(!long&&(prompt>budget.maxInput||amount.revenueMicroCny>budget.reservedMicroCny))))throw new Error('实际用量超过预占，需人工对账')
    }
    const [history] = await tx.select({ prices: modelPriceHistory.prices, maxPromptTokens: modelPriceHistory.maxPromptTokens }).from(modelPriceHistory)
      .innerJoin(models, eq(models.id, modelPriceHistory.modelRowId))
      .where(and(eq(models.modelId, ctx.requestedModel), eq(modelPriceHistory.version, ctx.snapshot.version))).limit(1)
    if (!history || history.maxPromptTokens !== ctx.snapshot.maxPromptTokens) throw new Error('价格历史不存在或上下文不一致')
    const frozen = normalizePrices(ctx.snapshot.standard ?? ctx.snapshot.prices)
    const saved = normalizePrices(history.prices)
    if ((['input','output','cacheRead','cacheWrite'] as const).some(k => frozen[k] !== saved[k])) throw new Error('价格快照与历史记录不一致')
    const [balance] = await tx.select({ total: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}), 0)` }).from(creditLedger).where(eq(creditLedger.userId, ctx.userId))
    const [held]=await tx.select({total:sql<string>`coalesce(sum(${requestBudgets.reservedMicroCny}),0)`}).from(requestBudgets).where(and(eq(requestBudgets.userId,ctx.userId),inArray(requestBudgets.status,heldStates)))
    const own=budget?.reservedMicroCny??0
    // 真实路由的请求在预占时已放行（允许小幅透支），结算只记实际费用；其余仍须余额覆盖。
    const overdraftOk = budget?.route?.mode === 'real'
    if (!Number.isSafeInteger(Number(balance.total)) || (!overdraftOk && BigInt(balance.total)-BigInt(held.total)+BigInt(own)<BigInt(amount.revenueMicroCny))) throw new Error('余额不足')
    await tx.insert(usageCharges).values({ requestId: ctx.requestId, userId: ctx.userId, keyId: ctx.keyId, modelId: ctx.requestedModel, priceVersion: ctx.snapshot.version, snapshot: ctx.snapshot, tokens: usage, ...amount })
    if (amount.revenueMicroCny > 0) await tx.insert(creditLedger).values({ userId: ctx.userId, deltaMicroCny: -amount.revenueMicroCny, type: 'usage', refType: 'request', refId: ctx.requestId, note: ctx.requestedModel })
    if (user.invitedBy && amount.revenueMicroCny > 0) await recordCommission(tx, user, { requestId: ctx.requestId, modelId: ctx.requestedModel, paidTier: ctx.snapshot.tier ?? 'standard', revenueMicroCny: amount.revenueMicroCny, items: chargeItems(ctx.snapshot, usage, long) })
    const day = new Date().toISOString().slice(0, 10)
    await tx.insert(usageDaily).values({ userId: ctx.userId, day, model: ctx.requestedModel, requests: 1, inputTokens: usage.input, outputTokens: usage.output, cacheReadTokens: usage.cacheRead, cacheWriteTokens: usage.cacheWrite, ...amount }).onConflictDoUpdate({
      target: [usageDaily.userId, usageDaily.day, usageDaily.model],
      set: { requests: sql`${usageDaily.requests} + 1`, inputTokens: sql`${usageDaily.inputTokens} + ${usage.input}`, outputTokens: sql`${usageDaily.outputTokens} + ${usage.output}`, cacheReadTokens: sql`${usageDaily.cacheReadTokens} + ${usage.cacheRead}`, cacheWriteTokens: sql`${usageDaily.cacheWriteTokens} + ${usage.cacheWrite}`, revenueMicroCny: sql`${usageDaily.revenueMicroCny} + ${amount.revenueMicroCny}`, costMicroCny: sql`${usageDaily.costMicroCny} + ${amount.costMicroCny}` }
    })
    if(budget)await tx.update(requestBudgets).set({status:'settled',actualMicroCny:amount.revenueMicroCny,updatedAt:new Date()}).where(eq(requestBudgets.requestId,ctx.requestId))
    if(proof)await tx.insert(budgetReviews).values({requestId:ctx.requestId,actorId:proof.actorId,userId:ctx.userId,decision:'settle',evidence:proof.evidence,tokens:usage,actualMicroCny:amount.revenueMicroCny})
    return { applied: true, ...amount }
  })
}
