/**
 * 3A 真实渠道上架：真实探测 → 记录证据 → 管理员审批 → 路由上线、模型在售、分组上线。
 *
 * 与 1D/2B 模拟审批的区别：证据来自对上游的真实请求（模型列表 + 一次极小的对话），
 * 而不是本机模拟目录。审批后改价、改路由、改成本都会让绑定立即失效，需要重新探测。
 */
import { and, eq, ne } from 'drizzle-orm'
import { db } from '../db'
import { models, productGroupSettings, modelRoutes, modelRouteHistory, modelPublishChecks } from '../db/schema'
import { readCnyPrices } from '../pricing/cny-store'
import { normalizePrices, type CnyPrices } from '../pricing/cny'
import { evaluateLivePublish } from '../pricing/publish-guard'
import { egressFetch } from './egress'
import { readCredential } from './credentials'
import { strictUsage } from './strict-usage'
import { validateRoute, routePath, upstreamModelMatches, type RouteConfig } from './route-types'
import { assertLiveBinding, saveRoute } from './route-store'
import { boundedJson, object } from './nonstream-request'
import type { TokenUsage } from './usage'

const same = (a: CnyPrices, b: CnyPrices) => { const x = normalizePrices(a), y = normalizePrices(b); return (['input', 'output', 'cacheRead', 'cacheWrite'] as const).every(k => x[k] === y[k]) }
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
const CHECK_TTL_MS = 30 * 60 * 1000

/** 读取上游模型列表。部分中转站不提供 /v1/models，此时返回 null 而不是失败。 */
export async function listUpstreamModels(config: RouteConfig, credential: string, signal = AbortSignal.timeout(15000)): Promise<string[] | null> {
  const res = await egressFetch(config, { method: 'GET', path: '/v1/models', signal, credential })
  if (res.status === 401 || res.status === 403) { await res.body?.cancel(); throw new Error('上游拒绝了 API Key（' + res.status + '）') }
  if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) { await res.body?.cancel(); return null }
  const body = object(await boundedJson(res.body, 4 * 1024 * 1024))
  if (!Array.isArray(body.data)) return null
  const ids = body.data.flatMap(m => (m && typeof m === 'object' && typeof (m as { id?: unknown }).id === 'string') ? [(m as { id: string }).id] : [])
  return [...new Set(ids)].filter(id => /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(id)).sort()
}

/** 一次极小的真实对话请求，确认模型可用并能返回可信用量。 */
export async function probeModel(config: RouteConfig, credential: string, signal = AbortSignal.timeout(60000)): Promise<{ usage: TokenUsage; returnedModel: string; latencyMs: number }> {
  const c = validateRoute(config)
  const started = Date.now()
  const send = async (payload: Record<string, unknown>) => egressFetch(c, { method: 'POST', path: routePath(c.protocol), body: JSON.stringify(payload), signal, credential })
  const messages = [{ role: 'user', content: 'Reply with OK.' }]
  let res = await send(c.protocol === 'openai' ? { model: c.upstreamModel, messages, max_completion_tokens: 32 } : { model: c.upstreamModel, messages, max_tokens: 16 })
  // 少数兼容接口不认 max_completion_tokens，退回 max_tokens 再试一次。
  if (c.protocol === 'openai' && res.status === 400) { await res.body?.cancel(); res = await send({ model: c.upstreamModel, messages, max_tokens: 32 }) }
  if (!res.ok) {
    let detail = ''
    try { const b = object(await boundedJson(res.body, 64 * 1024)); const e = b.error as { message?: unknown } | undefined; if (e && typeof e.message === 'string') detail = '：' + e.message.slice(0, 160) } catch { /* 忽略 */ }
    throw new Error('上游探测失败 HTTP ' + res.status + detail)
  }
  const body = object(await boundedJson(res.body, 1024 * 1024))
  if (!upstreamModelMatches(c.upstreamModel, body.model)) throw new Error('上游返回的模型与配置不一致：' + String(body.model).slice(0, 80))
  const usage = strictUsage({ ...body, model: c.upstreamModel }, c.upstreamModel, c.protocol)
  return { usage, returnedModel: String(body.model), latencyMs: Date.now() - started }
}

/** 真实探测并保存证据（未上线）。探测发生在事务外，事务内再次核对价格版本。 */
export async function runLiveCheck(input: { modelRowId: string; productGroup: string; expectedVersion: number; config: RouteConfig; actorId: string }) {
  if (!input.actorId) throw new Error('未授权')
  const config = validateRoute({ ...input.config, costs: normalizePrices(input.config.costs) })
  if (config.mode !== 'real') throw new Error('只能探测真实路由')
  const credential = await readCredential(config.credentialRef)
  const listed = await listUpstreamModels(config, credential)
  if (listed && !listed.includes(config.upstreamModel)) throw new Error('上游模型列表中没有 ' + config.upstreamModel)
  const probe = await probeModel(config, credential)
  return db.transaction(async tx => {
    const [row] = await tx.select().from(models).where(eq(models.id, input.modelRowId)).for('update')
    if (!row || !['disabled', 'active'].includes(row.status) || row.priceVersion !== input.expectedVersion) throw new Error('模型状态或价格版本已变化，请刷新')
    const [group] = await tx.select().from(productGroupSettings).where(eq(productGroupSettings.groupId, input.productGroup))
    if (!group || group.groupId === 'unassigned' || group.protocol !== config.protocol) throw new Error('产品分组不存在或协议不匹配')
    const prices = readCnyPrices(row)
    if (!prices) throw new Error('人民币售价未配置')
    const report = evaluateLivePublish({ prices, costs: config.costs, version: row.priceVersion, contextWindow: row.contextWindow, maxPromptTokens: row.maxPricedPromptTokens, productGroup: group.groupId })
    const evidence = (config.evidence + ' | 真实探测 ' + probe.returnedModel + ' ' + probe.latencyMs + 'ms 用量 ' + probe.usage.input + '/' + probe.usage.output + ' | 模型列表' + (listed ? '包含该模型' : '不可用')).slice(0, 500)
    const [check] = await tx.insert(modelPublishChecks).values({ modelRowId: row.id, priceVersion: row.priceVersion, productGroup: group.groupId, upstreamModel: config.upstreamModel, upstreamGroup: config.upstreamGroup, channelId: config.channelId, costs: config.costs, prices, maxPromptTokens: row.maxPricedPromptTokens!, contextWindow: row.contextWindow, evidence, actorId: input.actorId, source: 'live', status: 'checked', expiresAt: new Date(Date.now() + CHECK_TTL_MS) }).returning()
    return { check, report, probe: { ...probe, listed: listed !== null } }
  })
}

/** 管理员审批真实路由：绑定上线、模型在售、分组上线，同一事务并写入历史。 */
export async function approveLiveRoute(input: { id: string; revision: number; checkId: string; actorId: string }, outer?: Tx) {
  if (!input.actorId) throw new Error('未授权')
  const run = async (tx: Tx) => {
    const [initial] = await tx.select().from(modelRoutes).where(eq(modelRoutes.id, input.id))
    if (!initial) throw new Error('路由不存在')
    const [model] = await tx.select().from(models).where(eq(models.id, initial.modelRowId)).for('update')
    const [binding] = await tx.select().from(modelRoutes).where(eq(modelRoutes.id, input.id)).for('update')
    if (!binding || binding.revision !== input.revision || binding.revision >= 2147483647 || binding.status !== 'draft' || binding.config.mode !== 'real') throw new Error('只允许审批当前真实路由草稿')
    const [group] = await tx.select().from(productGroupSettings).where(eq(productGroupSettings.groupId, binding.productGroup)).for('update')
    const [check] = await tx.select().from(modelPublishChecks).where(eq(modelPublishChecks.id, input.checkId)).for('update')
    if (!model || !group || !check || check.actorId !== input.actorId || check.source !== 'live' || check.status !== 'checked' || check.expiresAt.getTime() <= Date.now()) throw new Error('真实探测证据无效、已使用或已过期')
    const c = validateRoute(binding.config)
    if (check.modelRowId !== model.id || check.productGroup !== group.groupId || check.priceVersion !== model.priceVersion || binding.priceVersion !== model.priceVersion || check.upstreamModel !== c.upstreamModel || check.upstreamGroup !== c.upstreamGroup || check.channelId !== c.channelId || !same(check.costs, c.costs)) throw new Error('探测证据与路由草稿不一致，请重新探测')
    const prices = readCnyPrices(model)
    if (!prices || !same(prices, check.prices) || model.maxPricedPromptTokens !== check.maxPromptTokens || model.contextWindow !== check.contextWindow) throw new Error('价格或上下文已变化')
    if (group.protocol !== c.protocol) throw new Error('产品分组协议不匹配')
    const now = new Date()
    const [approved] = await tx.update(modelPublishChecks).set({ status: 'live_approved', approvedAt: now }).where(eq(modelPublishChecks.id, check.id)).returning()
    const [liveModel] = model.status === 'active' ? [model] : await tx.update(models).set({ status: 'active', updatedAt: now }).where(eq(models.id, model.id)).returning()
    const [liveGroup] = group.status === 'live' ? [group] : await tx.update(productGroupSettings).set({ status: 'live', updatedAt: now }).where(eq(productGroupSettings.groupId, group.groupId)).returning()
    const [updated] = await tx.update(modelRoutes).set({ revision: binding.revision + 1, status: 'live', checkId: check.id, actorId: input.actorId, updatedAt: now }).where(eq(modelRoutes.id, binding.id)).returning()
    assertLiveBinding(updated, liveModel, liveGroup, approved)
    await tx.insert(modelRouteHistory).values({ bindingId: updated.id, revision: updated.revision, priceVersion: updated.priceVersion, config: updated.config, checkId: updated.checkId, status: updated.status, actorId: input.actorId })
    return updated
  }
  return outer ? run(outer) : db.transaction(run)
}

/**
 * 换掉正在用的线路：新线路已经探测通过，这里在同一个事务里存新版本并上线。
 * 中途任何一步不通过都整体撤销，原线路一直有效。
 */
export async function replaceLiveRoute(input: Parameters<typeof saveRoute>[0] & { checkId: string }) {
  return db.transaction(async tx => {
    const draft = await saveRoute(input, tx)
    return approveLiveRoute({ id: draft.id, revision: draft.revision, checkId: input.checkId, actorId: input.actorId }, tx)
  })
}

/** 下线真实路由；该模型若没有其它在线路由则一并下架。 */
export async function suspendLiveRoute(input: { id: string; actorId: string }) {
  if (!input.actorId) throw new Error('未授权')
  return db.transaction(async tx => {
    const [initial] = await tx.select().from(modelRoutes).where(eq(modelRoutes.id, input.id))
    if (!initial) throw new Error('路由不存在')
    const [model] = await tx.select().from(models).where(eq(models.id, initial.modelRowId)).for('update')
    const [binding] = await tx.select().from(modelRoutes).where(eq(modelRoutes.id, input.id)).for('update')
    if (!model || !binding || binding.status !== 'live') throw new Error('路由未在线')
    const now = new Date()
    const [updated] = await tx.update(modelRoutes).set({ revision: binding.revision + 1, status: 'suspended', actorId: input.actorId, updatedAt: now }).where(eq(modelRoutes.id, binding.id)).returning()
    await tx.insert(modelRouteHistory).values({ bindingId: updated.id, revision: updated.revision, priceVersion: updated.priceVersion, config: updated.config, checkId: updated.checkId, status: updated.status, actorId: input.actorId })
    const others = await tx.select({ id: modelRoutes.id }).from(modelRoutes).where(and(eq(modelRoutes.modelRowId, model.id), eq(modelRoutes.status, 'live'), ne(modelRoutes.id, binding.id)))
    if (!others.length && model.status === 'active') await tx.update(models).set({ status: 'disabled', updatedAt: now }).where(eq(models.id, model.id))
    return updated
  })
}
