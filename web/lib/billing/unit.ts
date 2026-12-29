/**
 * 3D 按张/按秒/按条计费。
 * 与 Token 计费不同，单位数在请求时即可确定（张数、秒数），因此采用「预扣 → 成功结算/少出退差 → 明确失败全额退款」：
 * 预扣直接写负流水，自然占用余额，不会与 Token 请求的预占互相超额；结果未知时保留扣款并转人工核对。
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { db } from '../db'
import { users, creditLedger, requestBudgets } from '../db/schema'
import { unitModels, unitCharges, type UnitUpstream } from '../db/schema-unit'
import { normalizeRate } from '../pricing/cny'
import { effectiveTier, tierRate, tierUnitPrices, type Tier } from '../pricing/tiers'
import { allRates, ratesFor } from '../pricing/member-prices'
import { recordCommission } from '../partner/commission'
import { egressGrants } from '../gateway/egress'
import { isCredentialRef } from '../gateway/credentials'
import { validRefLimits } from '../gateway/video-seedance'
import { heldStates } from '../gateway/budget'
import type { RouteConfig } from '../gateway/route-types'

/** 当前开放网关的类型。 */
export const LIVE_KINDS = new Set(['image', 'video', 'audio'])
const scaled = (v: string) => BigInt(normalizeRate(v).replace('.', ''))
export function unitAmount(rate: string, units: number) {
  if (!Number.isSafeInteger(units) || units < 1 || units > 10000) throw new Error('计费单位数无效')
  // rate 为 6 位小数的元，乘单位数即微元（无需舍入）。
  const micro = scaled(rate) * BigInt(units)
  if (micro > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('金额超过安全范围')
  return Number(micro)
}
export function checkUnitMargin(prices: Record<string, string>, costs: Record<string, string> | null, minPct = 5) {
  if (!costs) return '缺少成本'
  for (const [k, p] of Object.entries(prices)) {
    const c = costs[k]
    if (c === undefined) return '规格「' + k + '」缺少成本'
    const s = scaled(p), cc = scaled(c)
    if (s === BigInt(0) || (s - cc) * BigInt(100) < s * BigInt(minPct)) return '规格「' + k + '」毛利不足 ' + minPct + '%'
  }
  if (Object.keys(costs).some(k => prices[k] === undefined)) return '成本中有未定价的规格'
  return null
}
export function unitRouteConfig(u: UnitUpstream): RouteConfig {
  return { mode: 'real', provider: u.provider, origin: u.origin, upstreamGroup: 'default', upstreamModel: u.upstreamModel, channelId: 1, protocol: 'openai', authStyle: u.authStyle, credentialRef: u.credentialRef, costs: { input: '0', output: '0', cacheRead: null, cacheWrite: null }, evidence: 'unit model upstream' }
}
function validateUpstream(u: UnitUpstream) {
  const grant = egressGrants().find(g => g.provider === u.provider && g.origin === u.origin && g.protocol === 'openai')
  if (!grant) throw new Error('上游地址未获服务端出口授权（需 OpenAI 兼容协议）')
  if (!isCredentialRef(u.credentialRef)) throw new Error('凭据引用无效（YUNMENG_ROUTE_KEY_xxx 或 secret:ROUTE_KEY_xxx）')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(u.upstreamModel)) throw new Error('上游模型 ID 无效')
  if (u.apiFormat !== undefined && u.apiFormat !== 'openai' && u.apiFormat !== 'seedance') throw new Error('视频接口格式无效')
  const sec = (x: unknown) => x === undefined || (Number.isSafeInteger(x) && (x as number) >= 1 && (x as number) <= 60)
  if (!sec(u.minSeconds) || !sec(u.maxSeconds) || (u.minSeconds ?? 1) > (u.maxSeconds ?? 60)) throw new Error('时长范围无效')
  if (u.refLimits !== undefined && !validRefLimits(u.refLimits)) throw new Error('参考素材上限无效')
  return { ...u, authStyle: grant.authStyle }
}

export async function configureUnitModel(input: { id: string; version: number; costs: Record<string, string>; upstream: UnitUpstream; actorId: string }) {
  const upstream = validateUpstream(input.upstream)
  const costs = Object.fromEntries(Object.entries(input.costs).map(([k, v]) => [k, normalizeRate(v)]))
  return db.transaction(async tx => {
    const [m] = await tx.select().from(unitModels).where(eq(unitModels.id, input.id)).for('update')
    if (!m || m.version !== input.version) throw new Error('模型已变化，请刷新')
    if (m.status !== 'draft') throw new Error('在售模型请先下架再修改')
    const issue = checkUnitMargin(m.prices, costs); if (issue) throw new Error(issue)
    const [u] = await tx.update(unitModels).set({ costs, upstream, version: m.version + 1, actorId: input.actorId, updatedAt: new Date() }).where(eq(unitModels.id, m.id)).returning()
    return u
  })
}
export async function setUnitStatus(input: { id: string; version: number; live: boolean; actorId: string }) {
  return db.transaction(async tx => {
    const [m] = await tx.select().from(unitModels).where(eq(unitModels.id, input.id)).for('update')
    if (!m || m.version !== input.version) throw new Error('模型已变化，请刷新')
    if (input.live) {
      if (!LIVE_KINDS.has(m.kind)) throw new Error('该类型的网关尚未开放')
      const issue = checkUnitMargin(m.prices, m.costs ?? null); if (issue) throw new Error(issue)
      if (!m.upstream) throw new Error('请先配置上游'); validateUpstream(m.upstream)
    }
    const [u] = await tx.update(unitModels).set({ status: input.live ? 'live' : 'draft', version: m.version + 1, actorId: input.actorId, updatedAt: new Date() }).where(eq(unitModels.id, m.id)).returning()
    return u
  })
}

/** 在售且网关已开放的按次模型（/v1/models 展示）。 */
export async function liveUnitModels() {
  const rows = await db.select({ id: unitModels.modelId, name: unitModels.displayName, created: unitModels.updatedAt, kind: unitModels.kind }).from(unitModels).where(eq(unitModels.status, 'live')).orderBy(unitModels.modelId)
  return rows.filter(r => LIVE_KINDS.has(r.kind))
}
/** 在售按次模型的价格与时长范围（按用户档位；MCP 工具展示用，不含成本和上游信息）。 */
export async function listUnitPrices(tier: Tier = 'standard') {
  const rows = await db.select().from(unitModels).where(eq(unitModels.status, 'live')).orderBy(unitModels.modelId)
  const rates = tier === 'standard' ? null : await allRates()
  return rows.filter(r => LIVE_KINDS.has(r.kind) && r.upstream).map(r => ({ modelId: r.modelId, kind: r.kind, unit: r.unit, prices: tierUnitPrices(r.prices, r.costs ?? null, rates?.get(r.modelId) ?? {}, tier), apiFormat: r.upstream!.apiFormat ?? 'openai', minSeconds: r.upstream!.minSeconds, maxSeconds: r.upstream!.maxSeconds }))
}
export async function liveUnitModel(modelId: string, kind: string) {
  const [m] = await db.select().from(unitModels).where(and(eq(unitModels.modelId, modelId), eq(unitModels.status, 'live'), eq(unitModels.kind, kind)))
  return m ?? null
}

/** 某一档用户在这个按次模型上的价格（报价用，和 holdUnits 的扣费一致）。 */
export const unitPricesFor = async (m: { modelId: string; prices: Record<string, string>; costs: Record<string, string> | null }, tier: Tier) => tierUnitPrices(m.prices, m.costs ?? null, await ratesFor(m.modelId, tier), tier)

/** 预扣：用户锁内校验在售版本与可用余额（含 Token 请求预占），写待结算记录与负流水。 */
export async function holdUnits(input: { requestId: string; userId: string; keyId: string; modelId: string; version: number; variant: string; units: number }) {
  return db.transaction(async tx => {
    const [user] = await tx.select().from(users).where(eq(users.id, input.userId)).for('update')
    if (!user || user.status !== 'active') throw new Error('用户不可用')
    const [m] = await tx.select().from(unitModels).where(eq(unitModels.modelId, input.modelId)).for('share')
    if (!m || m.status !== 'live' || m.version !== input.version) throw new Error('模型已下架或价格已变化')
    const standard = m.prices[input.variant], cost = m.costs?.[input.variant]
    if (standard === undefined || cost === undefined) throw new Error('规格未定价')
    const tier = effectiveTier(user), rate = tier === 'standard' ? standard : tierRate(standard, cost, (await ratesFor(m.modelId, tier, tx))[input.variant], tier)
    const amount = unitAmount(rate, input.units)
    const [balance] = await tx.select({ total: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}),0)` }).from(creditLedger).where(eq(creditLedger.userId, input.userId))
    const [held] = await tx.select({ total: sql<string>`coalesce(sum(${requestBudgets.reservedMicroCny}),0)` }).from(requestBudgets).where(and(eq(requestBudgets.userId, input.userId), inArray(requestBudgets.status, heldStates)))
    if (BigInt(balance.total) - BigInt(held.total) < BigInt(amount)) throw new Error('可用余额不足')
    await tx.insert(unitCharges).values({ ...input, heldMicroCny: amount, priceTier: tier, upstreamRoute: m.upstream ?? null })
    if (amount > 0) await tx.insert(creditLedger).values({ userId: input.userId, deltaMicroCny: -amount, type: 'usage', refType: 'unit_request', refId: input.requestId, note: input.modelId + ' × ' + input.units })
    return { amount, rate, cost, upstream: m.upstream }
  })
}
/** 实际规格低于下单规格时的应收金额（微元）；只会少收，不会多收。 */
export type LowerCharge = { revenueMicroCny: number }
async function finish(requestId: string, actual: number | null, status: 'settled' | 'refunded' | 'review', reason: string, lower?: LowerCharge) {
  return db.transaction(async tx => {
    const [c] = await tx.select().from(unitCharges).where(eq(unitCharges.requestId, requestId)).for('update')
    if (!c) throw new Error('记录不存在')
    if (c.status !== 'pending' && !(c.status === 'review' && status !== 'review')) return c.status
    const [user] = await tx.select().from(users).where(eq(users.id, c.userId)).for('update')
    if (status === 'review') { await tx.update(unitCharges).set({ status, reason, updatedAt: new Date() }).where(eq(unitCharges.requestId, requestId)); return status }
    const [m] = await tx.select().from(unitModels).where(eq(unitModels.modelId, c.modelId))
    const units = status === 'refunded' ? 0 : actual!
    if (!Number.isSafeInteger(units) || units < 0 || units > c.units) throw new Error('实际单位数无效')
    const full = units === 0 ? 0 : Math.min(c.heldMicroCny, Math.round(c.heldMicroCny * units / c.units))
    if (lower && !(Number.isSafeInteger(lower.revenueMicroCny) && lower.revenueMicroCny >= 0)) throw new Error('实际金额无效')
    const revenue = lower ? Math.min(full, lower.revenueMicroCny) : full
    const costRate = m?.costs?.[c.variant]
    const cost = units === 0 || !costRate ? 0 : unitAmount(costRate, units)
    const refund = c.heldMicroCny - revenue
    if (refund > 0) await tx.insert(creditLedger).values({ userId: c.userId, deltaMicroCny: refund, type: 'refund', refType: 'unit_request', refId: requestId, note: reason.slice(0, 80) })
    await tx.update(unitCharges).set({ status: units === 0 ? 'refunded' : 'settled', revenueMicroCny: revenue, costMicroCny: cost, units: units || c.units, reason, updatedAt: new Date() }).where(eq(unitCharges.requestId, requestId))
    // 全额退款也记一行「没有佣金」，后台能查到原因
    if (user?.invitedBy) await recordCommission(tx, user, { requestId, modelId: c.modelId, paidTier: c.priceTier as Tier, revenueMicroCny: revenue, items: revenue > 0 ? [{ item: c.variant, qty: units, revenue, cost }] : [] })
    return units === 0 ? 'refunded' : 'settled'
  })
}
export async function recordUnitUsage(requestId: string, usage: unknown) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return
  const text = JSON.stringify(usage); if (text.length > 4000) return
  await db.update(unitCharges).set({ upstreamUsage: JSON.parse(text) }).where(eq(unitCharges.requestId, requestId))
}
export const settleUnits = (requestId: string, actual: number, lower?: LowerCharge) => actual === 0 ? finish(requestId, 0, 'refunded', '上游未生成') : finish(requestId, actual, 'settled', actual + ' 个单位' + (lower ? '，按实际分辨率收费' : ''), lower)
export const refundUnits = (requestId: string, reason: string) => finish(requestId, 0, 'refunded', reason)
export const reviewUnits = (requestId: string, reason: string) => finish(requestId, null, 'review', reason)
/** 待人工核对的扣款，附带是谁的。 */
export const listUnitReviews = () => db.select({ requestId: unitCharges.requestId, userId: unitCharges.userId, user: { id: users.id, email: users.email, username: users.username, memberNo: users.memberNo }, modelId: unitCharges.modelId, variant: unitCharges.variant, units: unitCharges.units, unit: unitModels.unit, heldMicroCny: unitCharges.heldMicroCny, reason: unitCharges.reason, createdAt: unitCharges.createdAt })
  .from(unitCharges).leftJoin(users, eq(users.id, unitCharges.userId)).leftJoin(unitModels, eq(unitModels.modelId, unitCharges.modelId)).where(eq(unitCharges.status, 'review')).orderBy(desc(unitCharges.createdAt)).limit(200)

/** 视频：记录上游任务 ID（创建成功后）。 */
export async function attachJob(requestId: string, jobId: string) {
  await db.update(unitCharges).set({ upstreamJobId: jobId, updatedAt: new Date() }).where(and(eq(unitCharges.requestId, requestId), eq(unitCharges.status, 'pending')))
}
export async function findCharge(requestId: string) {
  const [c] = await db.select().from(unitCharges).where(eq(unitCharges.requestId, requestId))
  return c ?? null
}
