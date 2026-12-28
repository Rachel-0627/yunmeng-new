/**
 * 会员价格导入：读价格表第一张工作表，和网站在售规格逐行核对 → 预览 → 确认后一次性换价。
 * 确认时在同一个事务里：换标准会员价（模型保持在售，不用重新上架）、写高级/企业价和佣金比例。
 * 进货价不改，只用来核对。表里没有的规格（例如网站有、表里没有的缓存写入）保持原样，预览会列出来。
 * 后台也可以在表格里手动改三档价格，没上架的模型也能改（editMemberPrices），佣金比例按新价格重算（partner/commission-rate.ts）。
 * 每次导入或手动修改都存着改之前的价格，最近一次可以整体撤回。
 */
import { and, desc, eq } from 'drizzle-orm'
import { commissionBps, commissionRules } from '../partner/commission-rate'
import { db } from '../db'
import { models, modelPriceHistory, modelPublishChecks, modelRoutes, modelRouteHistory, unitModels, memberPrices, memberPriceBatches } from '../db/schema'
import { checkUnitMargin } from '../billing/unit'
import { assertAdmin } from '../partner/admin'
import { checkCnyMargin, normalizeRate, type CnyPrices } from './cny'
import { readCnyPrices } from './cny-store'
import { readXlsx, type SheetRow } from './excel/xlsx'
import { allRates, feeBps, modelRates } from './member-prices'
import { TOKEN_LABEL, type MemberPriceRow, type MemberRate } from './member-types'
import { invalidateModelCache } from './registry'
import { micro, priceIssues, readEdit, type PriceInput } from './price-edit'
import { siteModels, TOKEN_KEYS, type SiteModel } from './tier-view'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
const HEAD = { model: '模型名称', spec: '规格名称', unit: '计费单位', cost: '云梦成本价', standard: '标准会员售价', agent: '高级会员售价', channel: '企业合作售价', standardPct: '标准会员佣金比例', agentPct: '高级会员佣金比例', join: '是否参与邀请佣金' } as const
const TOKEN_SPEC: Record<string, (typeof TOKEN_KEYS)[number]> = Object.fromEntries(TOKEN_KEYS.map(k => [TOKEN_LABEL[k], k]))

const MAX_BPS = 5000
const num = (v: string) => Number(v)

export type FileRow = { row: number; modelId: string; spec: string; unit: string; cost: string; standard: string; agent: string; channel: string; standardPct: string; agentPct: string; join: string }
export function parseMemberSheet(sheet: SheetRow[]): FileRow[] {
  const at = sheet.findIndex(r => r.cells.includes(HEAD.model) && r.cells.includes(HEAD.standard))
  if (at < 0) throw new Error('第一张工作表里没有找到「模型名称」「标准会员售价」这一行表头')
  const col = Object.fromEntries(Object.entries(HEAD).map(([k, name]) => {
    const i = sheet[at].cells.indexOf(name)
    if (i < 0 || sheet[at].cells.lastIndexOf(name) !== i) throw new Error('表头缺少或重复：' + name)
    return [k, i]
  })) as Record<keyof typeof HEAD, number>
  const rows = sheet.slice(at + 1).filter(r => r.cells[col.model]).map(r => {
    const g = (k: keyof typeof HEAD) => r.cells[col[k]] ?? ''
    return { row: r.row, modelId: g('model'), spec: g('spec'), unit: g('unit'), cost: g('cost'), standard: g('standard'), agent: g('agent'), channel: g('channel'), standardPct: g('standardPct'), agentPct: g('agentPct'), join: g('join') }
  })
  if (!rows.length) throw new Error('表里没有价格')
  return rows
}
/** 表里的规格名 → 网站的规格名。「带参考视频 4K」→「2160p 有参考」，音频「带参考视频（元 / 秒）」→「有参考」。 */
export function specVariant(spec: string): string {
  const s = spec.replace(/[（(].*?[）)]/g, '').replace(/\s+/g, ' ').trim()
  const video = /^(不带参考视频|带参考视频)(?: (.+))?$/.exec(s)
  if (!video) return s
  const res = video[2]?.toLowerCase().replace(/^4k$/, '2160p')
  return video[1] === '带参考视频' ? (res ? res + ' 有参考' : '有参考') : res ?? '标准'
}
const price = (v: string) => { const n = Number(v); if (!v.trim() || !Number.isFinite(n) || n <= 0) throw new Error(); return normalizeRate(n.toFixed(6)) }
const bps = (v: string) => { const n = Number(v); if (!v.trim() || !Number.isFinite(n) || n < 0) throw new Error(); return Math.round(n * 10_000) }

/** 逐行核对。对不上网站规格、价格顺序不对、卖得比进货价低等都算错误，有错误就不能确认。 */
export function checkMemberRows(file: FileRow[], site: Map<string, SiteModel>, current: Map<string, Record<string, MemberRate>>): { rows: MemberPriceRow[]; missing: string[] } {
  const seen = new Set<string>()
  const rows = file.map((f): MemberPriceRow => {
    const errors: string[] = [], warnings: string[] = [], m = site.get(f.modelId)
    const variant = m?.kind === 'token' ? TOKEN_SPEC[f.spec] ?? f.spec : specVariant(f.spec), live = m?.specs.get(variant)
    if (!m) errors.push('网站没有在售的这个模型')
    else if (!live) errors.push('网站上这个模型没有这个规格')
    else if (!f.unit.replace(/\s/g, '').includes(m.unit.replace(/\s/g, ''))) errors.push('计费单位和网站不同（网站按' + m.unit + '）')
    const key = f.modelId + '\n' + variant
    if (seen.has(key)) errors.push('重复的一行'); seen.add(key)
    const read = <T,>(name: string, v: string, parse: (v: string) => T, fallback: T) => { try { return parse(v) } catch { errors.push(name + '无效'); return fallback } }
    const joins = f.join === '是'
    if (f.join !== '是' && f.join !== '否') errors.push('「是否参与邀请佣金」要填是或否')
    const after: MemberRate = {
      standard: read('标准价', f.standard, price, '0.000000'), agent: read('高级价', f.agent, price, '0.000000'), channel: f.channel.trim() ? read('企业价', f.channel, price, null) : null,
      standardBps: joins ? read('标准会员佣金比例', f.standardPct, bps, 0) : 0, agentBps: joins ? read('高级会员佣金比例', f.agentPct, bps, 0) : 0,
    }
    const fileCost = f.cost.trim() ? read('成本价', f.cost, price, null) : null, cost = live?.cost ?? null
    if (!errors.length) {
      errors.push(...priceIssues(after, cost))
      if (after.agentBps < after.standardBps) errors.push('高级会员佣金比例低于标准会员')
      if (after.agentBps > MAX_BPS) errors.push('佣金比例超过 50%')
      if (after.channel === null) warnings.push('没有企业价，企业合作按高级价收')
      if (cost !== null && fileCost !== null && Math.abs(num(cost) - num(fileCost)) > num(cost) * 0.005) warnings.push('表里进货价 ' + num(fileCost) + ' 和网站 ' + num(cost) + ' 不同，利润会有出入')
    }
    return { row: f.row, modelId: f.modelId, variant, label: TOKEN_SPEC[f.spec] ? f.spec : variant, unit: m?.unit ?? f.unit, kind: m?.kind ?? 'unit', cost, fileCost, before: { standard: live?.standard ?? null, member: current.get(f.modelId)?.[variant] ?? null }, after, errors, warnings }
  })
  const missing = [...site].flatMap(([id, m]) => [...m.specs.keys()].filter(v => !seen.has(id + '\n' + v)).map(v => id + ' ' + (m.kind === 'token' ? TOKEN_LABEL[v] : v)))
  return { rows, missing }
}

export async function previewMemberPrices(data: Uint8Array, fileName: string, actorId: string) {
  const { rows, missing } = checkMemberRows(parseMemberSheet(readXlsx(data, { firstSheet: true })), await siteModels(), await allRates())
  const [batch] = await db.insert(memberPriceBatches).values({ actorId, fileName: fileName.slice(0, 120), rows, expiresAt: new Date(Date.now() + 30 * 60_000) }).returning()
  return { id: batch.id, rows, missing }
}

type Change = { modelId: string; variant: string; /** 改之前的标准价，没定过价为空 */ expected: string | null; standard: string | null; member: MemberRate | null }
const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? null) === null || (b ?? null) === null ? (a ?? null) === (b ?? null) : micro(a!) === micro(b!)
const moved = (modelId: string) => new Error(modelId + ' 的价格刚刚变过，请刷新页面后重试')
/** 换在售 Token 模型的标准价：新价格版本 + 沿用原审批的新审批 + 路由指向新审批，全程保持在售。 */
async function repriceTokens(tx: Tx, modelId: string, changes: Change[], actorId: string, liveOnly: boolean) {
  const [m] = await tx.select().from(models).where(eq(models.modelId, modelId)).for('update')
  if (m && m.status !== 'active' && !liveOnly) return repriceDraft(tx, m, changes, actorId)
  const old = m && readCnyPrices(m)
  if (!m || !old || m.status !== 'active') return false
  const prices: CnyPrices = { ...old }
  for (const c of changes) {
    const k = c.variant as keyof CnyPrices
    if (old[k] === null || c.standard === null || !same(old[k], c.expected)) throw moved(modelId)
    prices[k] = normalizeRate(c.standard)
  }
  if (TOKEN_KEYS.every(k => prices[k] === old[k])) return true
  const version = m.priceVersion + 1
  const routes = await tx.select({ route: modelRoutes, check: modelPublishChecks }).from(modelRoutes).innerJoin(modelPublishChecks, eq(modelPublishChecks.id, modelRoutes.checkId)).where(and(eq(modelRoutes.modelRowId, m.id), eq(modelRoutes.status, 'live'))).for('update')
  const issue = checkCnyMargin(prices, routes.map(r => r.check.costs)); if (issue) throw new Error(modelId + ' ' + issue)
  await tx.update(models).set({ sellInputCny: prices.input, sellOutputCny: prices.output, sellCacheReadCny: prices.cacheRead, sellCacheWriteCny: prices.cacheWrite, priceVersion: version, publicPreviewVersion: m.publicPreviewVersion === m.priceVersion ? version : m.publicPreviewVersion, updatedAt: new Date() }).where(eq(models.id, m.id))
  await tx.insert(modelPriceHistory).values({ modelRowId: m.id, version, prices, maxPromptTokens: m.maxPricedPromptTokens, changedBy: actorId })
  for (const { route, check } of routes) {
    const { id: _id, createdAt: _at, ...copy } = check
    const [next] = await tx.insert(modelPublishChecks).values({ ...copy, priceVersion: version, prices, actorId, approvedAt: new Date(), evidence: ('会员价格改动：只改售价，沿用审批 ' + check.id + '；' + check.evidence).slice(0, 1000) }).returning({ id: modelPublishChecks.id })
    const values = { revision: route.revision + 1, priceVersion: version, checkId: next.id, actorId, updatedAt: new Date() }
    await tx.update(modelRoutes).set(values).where(eq(modelRoutes.id, route.id))
    await tx.insert(modelRouteHistory).values({ bindingId: route.id, revision: values.revision, priceVersion: version, config: route.config, checkId: next.id, status: route.status, actorId })
  }
  return true
}
/** 没上架的 Token 模型：只换价格和版本，不上架；上架前仍要重新核对。撤回时可以回到没定过价。 */
async function repriceDraft(tx: Tx, m: typeof models.$inferSelect, changes: Change[], actorId: string) {
  const old = readCnyPrices(m), prices: Record<(typeof TOKEN_KEYS)[number], string | null> = old ? { ...old } : { input: null, output: null, cacheRead: null, cacheWrite: null }
  for (const c of changes) {
    const k = c.variant as (typeof TOKEN_KEYS)[number]
    if (!same(prices[k], c.expected)) throw moved(m.modelId)
    prices[k] = c.standard === null ? null : normalizeRate(c.standard)
  }
  if (TOKEN_KEYS.every(k => same(prices[k], old?.[k]))) return true
  const { input, output } = prices, version = m.priceVersion + 1
  if ((input === null || output === null) && TOKEN_KEYS.some(k => prices[k] !== null)) throw new Error(m.modelId + ' 还没定过价，输入和输出的标准价要一起填')
  await tx.update(models).set({ sellInputCny: input, sellOutputCny: output, sellCacheReadCny: prices.cacheRead, sellCacheWriteCny: prices.cacheWrite, priceVersion: version, publicPreviewVersion: input !== null && m.publicPreviewVersion === m.priceVersion ? version : m.publicPreviewVersion, updatedAt: new Date() }).where(eq(models.id, m.id))
  if (input !== null && output !== null) await tx.insert(modelPriceHistory).values({ modelRowId: m.id, version, prices: { ...prices, input, output }, maxPromptTokens: m.maxPricedPromptTokens, changedBy: actorId })
  return true
}
async function repriceUnits(tx: Tx, modelId: string, changes: Change[], actorId: string, liveOnly: boolean) {
  const [u] = await tx.select().from(unitModels).where(eq(unitModels.modelId, modelId)).for('update')
  if (!u || (liveOnly && u.status !== 'live')) throw new Error(modelId + ' 已下架，请重新上传核对')
  const prices = { ...u.prices }
  for (const c of changes) {
    if (prices[c.variant] === undefined || c.standard === null || !same(prices[c.variant], c.expected)) throw moved(modelId)
    if (micro(prices[c.variant]) !== micro(c.standard)) prices[c.variant] = normalizeRate(c.standard)
  }
  if (Object.keys(prices).every(k => prices[k] === u.prices[k])) return
  const issue = u.status === 'live' ? checkUnitMargin(prices, u.costs ?? null) : null; if (issue) throw new Error(modelId + ' ' + issue)
  await tx.update(unitModels).set({ prices, version: u.version + 1, actorId, updatedAt: new Date() }).where(eq(unitModels.id, u.id))
}
async function applyChanges(tx: Tx, changes: Change[], actorId: string, liveOnly = false) {
  const byModel = Map.groupBy(changes, c => c.modelId)
  // 固定顺序加锁，避免和其他改价操作互相等待
  for (const modelId of [...byModel.keys()].sort()) {
    const list = byModel.get(modelId)!
    if (!(await repriceTokens(tx, modelId, list, actorId, liveOnly))) await repriceUnits(tx, modelId, list, actorId, liveOnly)
    for (const c of list) {
      if (!c.member) { await tx.delete(memberPrices).where(and(eq(memberPrices.modelId, modelId), eq(memberPrices.variant, c.variant))); continue }
      const values = { ...c.member, actorId, updatedAt: new Date() }
      await tx.insert(memberPrices).values({ modelId, variant: c.variant, ...values }).onConflictDoUpdate({ target: [memberPrices.modelId, memberPrices.variant], set: values })
    }
  }
}
export async function commitMemberPrices(id: string, actorId: string) {
  const count = await db.transaction(async tx => {
    await assertAdmin(tx, actorId)
    const [b] = await tx.select().from(memberPriceBatches).where(and(eq(memberPriceBatches.id, id), eq(memberPriceBatches.actorId, actorId))).for('update')
    if (!b || b.status !== 'preview') throw new Error('这次导入已经处理过')
    if (b.expiresAt.getTime() <= Date.now()) throw new Error('预览已过期，请重新上传')
    if (b.rows.some(r => r.errors.length)) throw new Error('还有不能导入的行，请改好表格后重新上传')
    await applyChanges(tx, b.rows.map(r => ({ modelId: r.modelId, variant: r.variant, expected: r.before.standard, standard: r.after.standard, member: r.after })), actorId, true)
    await tx.update(memberPriceBatches).set({ status: 'committed', committedAt: new Date() }).where(eq(memberPriceBatches.id, id))
    return b.rows.length
  })
  invalidateModelCache()
  return count
}
export type PriceEdit = PriceInput & { modelId: string; variant: string; /** 打开页面时看到的价格，用来发现别人同时在改 */ seen: { standard: string | null; agent: string | null; channel: string | null } }
/** 手动改价，可以一次改多个模型：没变的规格跳过，变了的规格重算佣金比例，保存后马上生效；整批一起成功或一起不改。 */
export async function editMemberPrices(edits: PriceEdit[], actorId: string) {
  const rules = commissionRules()
  if (!rules) throw new Error('服务器还没配置佣金规则，暂时不能手动改价')
  const [site, fee] = await Promise.all([siteModels(true), feeBps()]), byModel = Map.groupBy(edits, e => e.modelId)
  const count = await db.transaction(async tx => {
    await assertAdmin(tx, actorId)
    const rows: MemberPriceRow[] = []
    for (const modelId of [...byModel.keys()].sort()) {
      const m = site.get(modelId), list = byModel.get(modelId)!
      if (!m) throw new Error(modelId + ' 已经不在网站上，请刷新页面')
      if (new Set(list.map(e => e.variant)).size !== list.length) throw new Error(modelId + ' 有重复的规格，请刷新页面')
      // 先锁住模型，再读会员价，两个人同时改时后一个会被拦下
      if (m.kind === 'token') await tx.select({ id: models.id }).from(models).where(eq(models.modelId, modelId)).for('update')
      else await tx.select({ id: unitModels.id }).from(unitModels).where(eq(unitModels.modelId, modelId)).for('update')
      const current = await modelRates(modelId, tx)
      for (const e of list) {
        const now = m.specs.get(e.variant), label = m.kind === 'token' ? TOKEN_LABEL[e.variant] : e.variant, member = current[e.variant] ?? null
        if (!now) throw new Error(modelId + ' 的规格变过，请刷新页面')
        const { next, issue } = readEdit(e, now.cost, m.live)
        if (!next) throw new Error(modelId + ' ' + label + '：' + issue)
        if (!same(now.standard, e.seen.standard) || !same(member?.agent, e.seen.agent) || !same(member?.channel, e.seen.channel)) throw new Error(modelId + ' 的价格刚刚被改过，请刷新页面再改')
        const bps = now.cost === null ? { standardBps: 0, agentBps: 0 } : commissionBps({ category: m.category, variant: e.variant, standard: num(next.standard), agent: num(next.agent), cost: num(now.cost), feeBps: fee }, rules)
        // 没进货价时定的会员价没有佣金比例，有了进货价以后可以原价重算
        const unrated = member && !member.standardBps && !member.agentBps && bps.agentBps > 0
        if (!unrated && same(next.standard, now.standard) && same(next.agent, member?.agent) && same(next.channel, member?.channel)) continue
        rows.push({ row: rows.length + 1, modelId, variant: e.variant, label, unit: m.unit, kind: m.kind, cost: now.cost, fileCost: null, before: { standard: now.standard, member }, after: { ...next, ...bps }, errors: [], warnings: [] })
      }
    }
    if (!rows.length) throw new Error('价格没有变化')
    await applyChanges(tx, rows.map(r => ({ modelId: r.modelId, variant: r.variant, expected: r.before.standard, standard: r.after.standard, member: r.after })), actorId)
    const now = new Date(), names = [...Map.groupBy(rows, r => r.modelId)].map(([id, l]) => id + '（' + l.map(r => r.label).join('、') + '）')
    await tx.insert(memberPriceBatches).values({ actorId, fileName: '手动修改 ' + names.slice(0, 3).join('，') + (names.length > 3 ? ' 等 ' + names.length + ' 个模型' : ''), rows, status: 'committed', expiresAt: now, committedAt: now })
    return rows.length
  })
  invalidateModelCache()
  return count
}
/** 只有最近一次改动（导入或手动修改）能撤回；之后又单独改过价的模型会让整个撤回失败，不会覆盖别人的改动。 */
export async function revertMemberPrices(id: string, actorId: string) {
  const count = await db.transaction(async tx => {
    await assertAdmin(tx, actorId)
    const [last] = await tx.select().from(memberPriceBatches).where(eq(memberPriceBatches.status, 'committed')).orderBy(desc(memberPriceBatches.committedAt)).limit(1).for('update')
    if (!last || last.id !== id) throw new Error('只能撤回最近一次改动')
    await applyChanges(tx, last.rows.map(r => ({ modelId: r.modelId, variant: r.variant, expected: r.after.standard, standard: r.before.standard, member: r.before.member })), actorId)
    await tx.update(memberPriceBatches).set({ status: 'reverted' }).where(eq(memberPriceBatches.id, id))
    return last.rows.length
  })
  invalidateModelCache()
  return count
}
export const lastMemberImport = async () => (await db.select({ id: memberPriceBatches.id, fileName: memberPriceBatches.fileName, committedAt: memberPriceBatches.committedAt }).from(memberPriceBatches).where(eq(memberPriceBatches.status, 'committed')).orderBy(desc(memberPriceBatches.committedAt)).limit(1))[0] ?? null
