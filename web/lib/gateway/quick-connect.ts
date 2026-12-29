/**
 * 3A 快速连接 ChatGPT（OpenAI 兼容上游）。
 *
 * 管理员只需要：选择出口地址（默认 OpenAI 官方）→ 粘贴 API Key → 测试连接 → 勾选已定价的 GPT 模型并填写成本。
 * 系统随后：加密保存 Key、建立 openai 协议产品分组、为每个模型保存真实路由草稿、真实探测，
 * 勾选「探测通过即上线」时直接审批上线。任何一步失败只影响该模型，不会回退到默认渠道。
 *
 * 模型已有在线路由时：先探测新线路，通过才切换；没通过就继续用原来的线路和原来的 Key，客户不受影响。
 *
 * 安全边界不变：只能连接服务端出口白名单内的地址；Key 只以密文落库；售价必须来自已导入的人民币价格；
 * 成本必须由管理员填写并通过 5% 毛利护栏。
 */
import { eq, inArray, sql } from 'drizzle-orm'
import { db } from '../db'
import { models, productGroupSettings, modelRoutes } from '../db/schema'
import { upstreams } from '../db/schema-upstreams'
import { unitModels } from '../db/schema-unit'
import { readCnyPrices } from '../pricing/cny-store'
import { normalizePrices, type CnyPrices } from '../pricing/cny'
import { egressGrants, type EgressGrant } from './egress'
import { readCredential } from './credentials'
import { listUpstreamModels, runLiveCheck, approveLiveRoute, replaceLiveRoute } from './live-check'
import { assertRouteCosts, saveRoute } from './route-store'
import type { RouteConfig } from './route-types'

/** 聊天/推理类 GPT 模型；排除嵌入、语音、图像、审核等非对话模型。 */
export function isChatModel(id: string) {
  if (/(embedding|whisper|tts|audio|realtime|transcribe|dall-e|image|moderation|search|davinci|babbage|instruct)/i.test(id)) return false
  return /^(gpt-|chatgpt-|o\d|codex)/i.test(id)
}

export function openaiGrants(): EgressGrant[] {
  return egressGrants().filter(g => g.protocol === 'openai')
}

function probeConfig(grant: EgressGrant, upstreamModel = 'probe'): RouteConfig {
  return { mode: 'real', provider: grant.provider, origin: grant.origin, upstreamGroup: 'default', upstreamModel, channelId: 1, protocol: 'openai', authStyle: grant.authStyle, credentialRef: 'secret:ROUTE_KEY_PROBE', costs: { input: '0', output: '0', cacheRead: null, cacheWrite: null }, evidence: 'quick connect probe' }
}

export function pickGrant(origin: string): EgressGrant {
  const grant = openaiGrants().find(g => g.origin === origin)
  if (!grant) throw new Error('该地址未获服务端出口授权')
  return grant
}

export type CandidateModel = { upstreamModel: string; modelRowId: string | null; priced: boolean; prices: CnyPrices | null; status: string | null; maxPromptTokens: number | null }

/** 第一步：用明文 Key 测试连接（不保存），列出上游 GPT 模型并标出本站是否已有人民币售价。 */
export async function testOpenAIConnection(input: { origin: string; apiKey: string }) {
  const grant = pickGrant(input.origin)
  const key = input.apiKey.trim()
  if (key.length < 8 || key.length > 512 || /\s/.test(key)) throw new Error('API Key 格式无效')
  const started = Date.now()
  const listed = await listUpstreamModels(probeConfig(grant), key)
  if (listed === null) throw new Error('上游没有返回模型列表；请确认地址是 OpenAI 兼容接口')
  const chat = listed.filter(isChatModel)
  const rows = chat.length ? await db.select().from(models).where(inArray(models.modelId, chat)) : []
  const byId = new Map(rows.map(r => [r.modelId, r]))
  const candidates: CandidateModel[] = chat.map(id => {
    const row = byId.get(id)
    const prices = row ? readCnyPrices(row) : null
    return { upstreamModel: id, modelRowId: row?.id ?? null, priced: Boolean(prices && row?.maxPricedPromptTokens), prices, status: row?.status ?? null, maxPromptTokens: row?.maxPricedPromptTokens ?? null }
  })
  return { provider: grant.provider, origin: grant.origin, latencyMs: Date.now() - started, total: listed.length, candidates }
}

const SLOT = /^[A-Z0-9_]{1,48}$/
export function credentialSlotFor(provider: string, groupId: string) {
  const slot = ('ROUTE_KEY_' + provider + '_' + groupId).toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 58)
  if (!SLOT.test(slot.slice('ROUTE_KEY_'.length))) throw new Error('无法生成凭据槽位')
  return slot
}

/** 新 Key 存在哪：同一把 Key 用原位置；原位置正被在线路由或按次模型使用时换一个新位置，不覆盖正在用的 Key。 */
async function slotForKey(base: string, key: string) {
  for (let i = 1; i <= 99; i++) {
    const slot = i === 1 ? base : base.slice(0, 55) + '_' + i, ref = 'secret:' + slot
    if (await readCredential(ref).catch(() => null) === key) return slot
    const [[route], [unit]] = await Promise.all([
      db.select({ id: modelRoutes.id }).from(modelRoutes).where(sql`${modelRoutes.status} = 'live' and ${modelRoutes.config}->>'credentialRef' = ${ref}`).limit(1),
      db.select({ id: unitModels.id }).from(unitModels).where(sql`${unitModels.upstream}->>'credentialRef' = ${ref}`).limit(1),
    ])
    if (!route && !unit) return slot
  }
  throw new Error('这个分组保存过的 Key 太多，没有位置存新的了')
}

export type QuickModel = { upstreamModel: string; costs: CnyPrices }
export type QuickResult = { upstreamModel: string; ok: boolean; status: 'live' | 'checked' | 'failed'; message: string }

/**
 * 第二步：保存并接入。saveSecretFn 由服务端 action 注入（加密存储依赖 server-only 模块与 SECRETS_KEK）。
 */
export async function quickConnectOpenAI(input: {
  origin: string; apiKey: string | null; groupId: string; groupName: string; models: QuickModel[]; goLive: boolean; actorId: string; evidence: string
  saveSecret: (slot: string, value: string) => Promise<void>
}): Promise<{ credentialRef: string; groupId: string; results: QuickResult[] }> {
  if (!input.actorId) throw new Error('未授权')
  const grant = pickGrant(input.origin)
  const groupId = input.groupId.trim().toLowerCase()
  if (!/^[a-z][a-z0-9-]{1,31}$/.test(groupId) || groupId === 'unassigned') throw new Error('产品分组标识须为小写字母开头的 2–32 位字母、数字或连字符')
  if (!input.models.length || input.models.length > 50) throw new Error('请选择 1–50 个模型')
  if (input.evidence.trim().length < 5) throw new Error('请填写成本来源说明（至少 5 个字）')
  const base = credentialSlotFor(grant.provider, groupId)
  let slot = base
  if (input.apiKey) {
    const key = input.apiKey.trim()
    if (key.length < 8 || key.length > 512 || /\s/.test(key)) throw new Error('API Key 格式无效')
    // 先确认 Key 可用，再落库，避免保存一把错 Key。
    await listUpstreamModels(probeConfig(grant), key)
    slot = await slotForKey(base, key)
    await input.saveSecret(slot, key)
  }
  const credentialRef = 'secret:' + slot
  const [existingGroup] = await db.select().from(productGroupSettings).where(eq(productGroupSettings.groupId, groupId))
  if (existingGroup && existingGroup.protocol !== 'openai') throw new Error('同名产品分组已存在且不是 OpenAI 协议')
  if (!existingGroup) await db.insert(productGroupSettings).values({ groupId, displayName: input.groupName.trim().slice(0, 40) || 'GPT', blurb: 'OpenAI GPT 系列', ratio: 1, status: 'pending', protocol: 'openai', upstreamId: grant.provider, secretSlot: slot })
  await db.insert(upstreams).values({ id: grant.provider, displayName: grant.label, baseUrl: grant.origin, authStyle: grant.authStyle, note: '快速连接创建' }).onConflictDoUpdate({ target: upstreams.id, set: { baseUrl: grant.origin, authStyle: grant.authStyle, updatedAt: new Date() } })

  const results: QuickResult[] = []
  for (const m of input.models) {
    let keepsOld = false
    try {
      const [row] = await db.select().from(models).where(eq(models.modelId, m.upstreamModel))
      if (!row) throw new Error('本站没有该模型，请先在价格表中导入人民币售价')
      const prices = readCnyPrices(row)
      if (!prices || !row.maxPricedPromptTokens) throw new Error('该模型缺少人民币售价或上下文计价上限')
      const [current] = await db.select().from(modelRoutes).where(eq(modelRoutes.modelRowId, row.id)).then(rs => rs.filter(r => r.productGroup === groupId))
      keepsOld = current?.status === 'live'
      // 没填新 Key 时沿用这条线路现在的 Key
      const old = current?.config.credentialRef
      const ref = !input.apiKey && old?.startsWith('secret:' + base.slice(0, 55)) ? old : credentialRef
      const config: RouteConfig = { mode: 'real', provider: grant.provider, origin: grant.origin, upstreamGroup: 'default', upstreamModel: m.upstreamModel, channelId: 1, protocol: 'openai', authStyle: grant.authStyle, credentialRef: ref, costs: normalizePrices(m.costs), evidence: input.evidence.trim().slice(0, 300) }
      const route = { modelRowId: row.id, productGroup: groupId, expectedRevision: current?.revision ?? 0, expectedPriceVersion: row.priceVersion, config, actorId: input.actorId }
      // 在线路由先不动，探测通过后再一次性切换
      if (keepsOld) assertRouteCosts(prices, config.costs)
      const binding = keepsOld ? null : await saveRoute(route)
      const { check, report } = await runLiveCheck({ modelRowId: row.id, productGroup: groupId, expectedVersion: row.priceVersion, config, actorId: input.actorId })
      const margin = report.worstMargin === null ? '' : '，最差毛利 ' + report.worstMargin.toFixed(1) + '%'
      if (!input.goLive) { results.push({ upstreamModel: m.upstreamModel, ok: true, status: 'checked', message: (binding ? '探测通过，等待在路由页审批' : '新线路探测通过，没有切换，原线路继续使用；要切换请勾选「直接上线」再连接一次') + margin }); continue }
      if (binding) await approveLiveRoute({ id: binding.id, revision: binding.revision, checkId: check.id, actorId: input.actorId })
      else await replaceLiveRoute({ ...route, checkId: check.id })
      results.push({ upstreamModel: m.upstreamModel, ok: true, status: 'live', message: (binding ? '已上线' : '新线路探测通过，已切换') + margin })
    } catch (e) {
      results.push({ upstreamModel: m.upstreamModel, ok: false, status: 'failed', message: (e instanceof Error ? e.message.slice(0, 200) : '失败') + (keepsOld ? '。原线路没有动，客户照常使用' : '') })
    }
  }
  return { credentialRef, groupId, results }
}
