/**
 * 3D 按张/按秒/按条计费。
 * 与 Token 计费不同，单位数在请求时即可确定（张数、秒数），因此采用「预扣 → 成功结算/少出退差 → 明确失败全额退款」：
 * 预扣直接写负流水，自然占用余额，不会与 Token 请求的预占互相超额；结果未知时保留扣款并转人工核对。
 */
import { and, eq, inArray, sql, desc, or, lt, isNull } from 'drizzle-orm'
import { db } from '../db'
import { users, creditLedger, requestBudgets, apiKeys, budgetReviews } from '../db/schema'
import { unitModels, unitCharges, type UnitUpstream } from '../db/schema-unit'
import { normalizeRate } from '../pricing/cny'
import { egressGrants } from '../gateway/egress'
import { isCredentialRef } from '../gateway/credentials'
import { heldStates } from '../gateway/budget'
import { assertDailyLimit } from './daily-limit'
import { unitReviewReady } from './unit-review-policy'
import { validateReviewProof,type ReviewProof } from '../gateway/review-policy'
import type { RouteConfig } from '../gateway/route-types'

/** 当前开放网关的类型；视频待确定上游接口格式后开放。 */
export const LIVE_KINDS = new Set(['image', 'video'])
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
export async function liveUnitModel(modelId: string, kind: string) {
  const [m] = await db.select().from(unitModels).where(and(eq(unitModels.modelId, modelId), eq(unitModels.status, 'live'), eq(unitModels.kind, kind)))
  return m ?? null
}

/** 预扣：用户锁内校验在售版本与可用余额（含 Token 请求预占），写待结算记录与负流水。 */
export async function holdUnits(input: { requestId: string; userId: string; keyId: string; modelId: string; version: number; variant: string; units: number }) {
  return db.transaction(async tx => {
    const [user] = await tx.select({ id: users.id, status: users.status }).from(users).where(eq(users.id, input.userId)).for('update')
    if (!user || user.status !== 'active') throw new Error('用户不可用')
    const [key]=await tx.select({id:apiKeys.id,dailyLimitMicroCny:apiKeys.dailyLimitMicroCny,legacyModelScope:apiKeys.legacyModelScope}).from(apiKeys).where(and(eq(apiKeys.id,input.keyId),eq(apiKeys.userId,input.userId),eq(apiKeys.status,'active'))).for('share')
    if(!key||key.legacyModelScope!==null)throw new Error('密钥不可用于按次模型')
    const [m] = await tx.select().from(unitModels).where(eq(unitModels.modelId, input.modelId)).for('share')
    if (!m || m.status !== 'live' || m.version !== input.version) throw new Error('模型已下架或价格已变化')
    const rate = m.prices[input.variant], cost = m.costs?.[input.variant]
    if (rate === undefined || cost === undefined) throw new Error('规格未定价')
    const amount = unitAmount(rate, input.units)
    const [balance] = await tx.select({ total: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}),0)` }).from(creditLedger).where(eq(creditLedger.userId, input.userId))
    const [held] = await tx.select({ total: sql<string>`coalesce(sum(${requestBudgets.reservedMicroCny}),0)` }).from(requestBudgets).where(and(eq(requestBudgets.userId, input.userId), inArray(requestBudgets.status, heldStates)))
    if (BigInt(balance.total) - BigInt(held.total) < BigInt(amount)) throw new Error('可用余额不足')
    await assertDailyLimit(tx,key.id,key.dailyLimitMicroCny,amount)
    await tx.insert(unitCharges).values({ ...input, heldMicroCny: amount, costRateSnapshot:normalizeRate(cost), upstreamRoute: m.upstream ?? null })
    if (amount > 0) await tx.insert(creditLedger).values({ userId: input.userId, deltaMicroCny: -amount, type: 'usage', refType: 'unit_request', refId: input.requestId, note: input.modelId + ' × ' + input.units })
    return { amount, rate, cost, upstream: m.upstream }
  })
}
async function finish(requestId: string, actual: number | null, status: 'settled' | 'refunded' | 'review', reason: string,proof?:ReviewProof) {
  return db.transaction(async tx => {
    const [initial]=await tx.select({userId:unitCharges.userId}).from(unitCharges).where(eq(unitCharges.requestId,requestId))
    if(!initial)throw new Error('记录不存在')
    // 与文本结算统一锁顺序，先用户再请求。
    const [owner]=await tx.select({id:users.id}).from(users).where(eq(users.id,initial.userId)).for('update')
    if(!owner)throw new Error('用户不存在')
    const [c] = await tx.select().from(unitCharges).where(eq(unitCharges.requestId, requestId)).for('update')
    if (!c) throw new Error('记录不存在')
    if(proof){
      validateReviewProof(proof)
      const [actor]=await tx.select({id:users.id}).from(users).where(and(eq(users.id,proof.actorId),eq(users.role,'admin'),eq(users.status,'active')))
      if(!actor)throw new Error('未授权')
      if(c.status!=='review'||!unitReviewReady(c))throw new Error('仅允许已超过15分钟等待期的待对账订单')
    }else{
      if(c.status==='review'&&status!=='review')throw new Error('待对账订单必须通过人工审计结算')
      if(c.status!=='pending')return c.status
    }
    if (status === 'review') { await tx.update(unitCharges).set({ status, reason, updatedAt: new Date() }).where(eq(unitCharges.requestId, requestId)); return status }
    const units = status === 'refunded' ? 0 : actual!
    if (!Number.isSafeInteger(units) || units < 0 || units > c.units) throw new Error('实际单位数无效')
    if(units>0&&c.costRateSnapshot===null)throw new Error('历史订单缺少成本快照，需核对原始证据后处理')
    const revenue = units === 0 ? 0 : Number(BigInt(c.heldMicroCny)*BigInt(units)/BigInt(c.units))
    const cost = units === 0 ? 0 : unitAmount(c.costRateSnapshot!, units)
    const refund = c.heldMicroCny - revenue
    if (refund > 0) await tx.insert(creditLedger).values({ userId: c.userId, deltaMicroCny: refund, type: 'refund', refType: 'unit_request', refId: requestId, note: reason.slice(0, 80) })
    await tx.update(unitCharges).set({ status: units === 0 ? 'refunded' : 'settled', revenueMicroCny: revenue, costMicroCny: cost, units: units || c.units, reason, updatedAt: new Date() }).where(eq(unitCharges.requestId, requestId))
    if(proof)await tx.insert(budgetReviews).values({requestId,userId:c.userId,actorId:proof.actorId,decision:units===0?'unit_release':'unit_settle',evidence:proof.evidence,actualMicroCny:revenue})
    return units === 0 ? 'refunded' : 'settled'
  })
}
export async function recordUnitUsage(requestId: string, usage: unknown) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return
  const text = JSON.stringify(usage); if (text.length > 4000) return
  await db.update(unitCharges).set({ upstreamUsage: JSON.parse(text) }).where(eq(unitCharges.requestId, requestId))
}
export const settleUnits = (requestId: string, actual: number) => actual === 0 ? finish(requestId, 0, 'refunded', '上游未生成') : finish(requestId, actual, 'settled', actual + ' 个单位')
export const refundUnits = (requestId: string, reason: string) => finish(requestId, 0, 'refunded', reason)
export const reviewUnits = (requestId: string, reason: string) => finish(requestId, null, 'review', reason)

/** 视频：记录上游任务 ID（创建成功后）。 */
export async function attachJob(requestId: string, jobId: string) {
  await db.update(unitCharges).set({ upstreamJobId: jobId, updatedAt: new Date() }).where(and(eq(unitCharges.requestId, requestId), eq(unitCharges.status, 'pending')))
}
export async function findCharge(requestId: string) {
  const [c] = await db.select().from(unitCharges).where(eq(unitCharges.requestId, requestId))
  return c ?? null
}

/** 人工裁决仅接受核实后的实际单位，0 表示确认未产生费用。 */
export async function reconcileUnitRequest(requestId:string,proof:ReviewProof,actual:number){
 validateReviewProof(proof)
 if(!Number.isSafeInteger(actual)||actual<0)throw new Error('实际单位数无效')
 return finish(requestId,actual,actual===0?'refunded':'settled','manual_unit_review',proof)
}
export async function promoteStaleUnit(requestId:string,actorId:string){
 return db.transaction(async tx=>{
  const [initial]=await tx.select({userId:unitCharges.userId}).from(unitCharges).where(eq(unitCharges.requestId,requestId))
  if(!initial)throw new Error('记录不存在')
  await tx.select({id:users.id}).from(users).where(eq(users.id,initial.userId)).for('update')
  const [actor]=await tx.select({id:users.id}).from(users).where(and(eq(users.id,actorId),eq(users.role,'admin'),eq(users.status,'active')))
  if(!actor)throw new Error('未授权')
  const [c]=await tx.select().from(unitCharges).where(eq(unitCharges.requestId,requestId)).for('update')
  if(!c||c.status!=='pending'||!unitReviewReady(c))throw new Error('未超时或存在上游任务，不能手工转待对账')
  await tx.update(unitCharges).set({status:'review',reason:'manual_stale_unit',updatedAt:new Date()}).where(eq(unitCharges.requestId,requestId))
 })
}
export async function listUnitReviewQueue(){
 return db.select({requestId:unitCharges.requestId,userId:unitCharges.userId,modelId:unitCharges.modelId,variant:unitCharges.variant,units:unitCharges.units,held:unitCharges.heldMicroCny,status:unitCharges.status,updatedAt:unitCharges.updatedAt,upstreamJobId:unitCharges.upstreamJobId}).from(unitCharges).where(or(eq(unitCharges.status,'review'),and(eq(unitCharges.status,'pending'),isNull(unitCharges.upstreamJobId),lt(unitCharges.updatedAt,new Date(Date.now()-15*60*1000))))).orderBy(desc(unitCharges.updatedAt)).limit(100)
}
