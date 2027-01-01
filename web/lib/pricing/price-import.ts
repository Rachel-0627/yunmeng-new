/**
 * 改售价。每个规格只有一个售价，所有用户同价。两种改法：
 *   - 导入价格表：读第一张工作表，和网站在售规格逐行核对 → 预览 → 确认后一次性换价。
 *   - 后台表格里手动改，没上架的模型也能改。
 * 在售模型换价后保持在售，不用重新上架。进货价不改，只用来核对。表里没有的规格保持原样，预览会列出来。
 * 每次都存着改之前的价格（member_price_batches，沿用旧表名），最近一次可以整体撤回。
 */
import { and, desc, eq } from 'drizzle-orm'
import { db } from '../db'
import { models, modelPriceHistory, modelPublishChecks, modelRoutes, modelRouteHistory, unitModels, memberPriceBatches } from '../db/schema'
import { checkUnitMargin } from '../billing/unit'
import { assertAdmin, type Tx } from '../auth/assert-admin'
import { checkCnyMargin, normalizeRate, type CnyPrices } from './cny'
import { readCnyPrices } from './cny-store'
import { readXlsx, type SheetRow } from './excel/xlsx'
import { TOKEN_LABEL, type PriceRow } from './price-types'
import { invalidateModelCache } from './registry'
import { micro, priceIssue, readEdit } from './price-edit'
import { siteModels, TOKEN_KEYS, type SiteModel } from './price-list'

const HEAD = { model: '模型名称', spec: '规格名称', unit: '计费单位', cost: '云梦成本价', price: '售价' } as const
const TOKEN_SPEC: Record<string, (typeof TOKEN_KEYS)[number]> = Object.fromEntries(TOKEN_KEYS.map(k => [TOKEN_LABEL[k], k]))

const num = (v: string) => Number(v)

export type FileRow = { row: number; modelId: string; spec: string; unit: string; cost: string; price: string }
export function parsePriceSheet(sheet: SheetRow[]): FileRow[] {
  const at = sheet.findIndex(r => r.cells.includes(HEAD.model) && r.cells.includes(HEAD.price))
  if (at < 0) throw new Error('第一张工作表里没有找到「模型名称」「售价」这一行表头')
  const col = Object.fromEntries(Object.entries(HEAD).map(([k, name]) => {
    const i = sheet[at].cells.indexOf(name)
    if (i < 0 || sheet[at].cells.lastIndexOf(name) !== i) throw new Error('表头缺少或重复：' + name)
    return [k, i]
  })) as Record<keyof typeof HEAD, number>
  const rows = sheet.slice(at + 1).filter(r => r.cells[col.model]).map(r => {
    const g = (k: keyof typeof HEAD) => r.cells[col[k]] ?? ''
    return { row: r.row, modelId: g('model'), spec: g('spec'), unit: g('unit'), cost: g('cost'), price: g('price') }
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

/** 逐行核对。对不上网站规格、毛利不够等都算错误，有错误就不能确认。 */
export function checkPriceRows(file: FileRow[], site: Map<string, SiteModel>): { rows: PriceRow[]; missing: string[] } {
  const seen = new Set<string>()
  const rows = file.map((f): PriceRow => {
    const errors: string[] = [], warnings: string[] = [], m = site.get(f.modelId)
    const variant = m?.kind === 'token' ? TOKEN_SPEC[f.spec] ?? f.spec : specVariant(f.spec), live = m?.specs.get(variant)
    if (!m) errors.push('网站没有在售的这个模型')
    else if (!live) errors.push('网站上这个模型没有这个规格')
    else if (!f.unit.replace(/\s/g, '').includes(m.unit.replace(/\s/g, ''))) errors.push('计费单位和网站不同（网站按' + m.unit + '）')
    const key = f.modelId + '\n' + variant
    if (seen.has(key)) errors.push('重复的一行'); seen.add(key)
    const read = <T,>(name: string, v: string, fallback: T) => { try { return price(v) } catch { errors.push(name + '无效'); return fallback } }
    const after = { standard: read('售价', f.price, '0.000000') }, fileCost = f.cost.trim() ? read('成本价', f.cost, null) : null, cost = live?.cost ?? null
    if (!errors.length) {
      const issue = priceIssue(after.standard, cost); if (issue) errors.push(issue)
      if (cost !== null && fileCost !== null && Math.abs(num(cost) - num(fileCost)) > num(cost) * 0.005) warnings.push('表里进货价 ' + num(fileCost) + ' 和网站 ' + num(cost) + ' 不同，利润会有出入')
    }
    return { row: f.row, modelId: f.modelId, variant, label: TOKEN_SPEC[f.spec] ? f.spec : variant, unit: m?.unit ?? f.unit, kind: m?.kind ?? 'unit', cost, fileCost, before: { standard: live?.price ?? null }, after, errors, warnings }
  })
  const missing = [...site].flatMap(([id, m]) => [...m.specs.keys()].filter(v => !seen.has(id + '\n' + v)).map(v => id + ' ' + (m.kind === 'token' ? TOKEN_LABEL[v] : v)))
  return { rows, missing }
}

export async function previewPrices(data: Uint8Array, fileName: string, actorId: string) {
  const { rows, missing } = checkPriceRows(parsePriceSheet(readXlsx(data, { firstSheet: true })), await siteModels())
  const [batch] = await db.insert(memberPriceBatches).values({ actorId, fileName: fileName.slice(0, 120), rows, expiresAt: new Date(Date.now() + 30 * 60_000) }).returning()
  return { id: batch.id, rows, missing }
}

type Change = { modelId: string; variant: string; /** 改之前的售价，没定过价为空 */ expected: string | null; price: string | null }
const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? null) === null || (b ?? null) === null ? (a ?? null) === (b ?? null) : micro(a!) === micro(b!)
const moved = (modelId: string) => new Error(modelId + ' 的价格刚刚变过，请刷新页面后重试')
/** 换在售 Token 模型的售价：新价格版本 + 沿用原审批的新审批 + 路由指向新审批，全程保持在售。 */
async function repriceTokens(tx: Tx, modelId: string, changes: Change[], actorId: string, liveOnly: boolean) {
  const [m] = await tx.select().from(models).where(eq(models.modelId, modelId)).for('update')
  if (m && m.status !== 'active' && !liveOnly) return repriceDraft(tx, m, changes, actorId)
  const old = m && readCnyPrices(m)
  if (!m || !old || m.status !== 'active') return false
  const prices: CnyPrices = { ...old }
  for (const c of changes) {
    const k = c.variant as keyof CnyPrices
    if (old[k] === null || c.price === null || !same(old[k], c.expected)) throw moved(modelId)
    prices[k] = normalizeRate(c.price)
  }
  if (TOKEN_KEYS.every(k => prices[k] === old[k])) return true
  const version = m.priceVersion + 1
  const routes = await tx.select({ route: modelRoutes, check: modelPublishChecks }).from(modelRoutes).innerJoin(modelPublishChecks, eq(modelPublishChecks.id, modelRoutes.checkId)).where(and(eq(modelRoutes.modelRowId, m.id), eq(modelRoutes.status, 'live'))).for('update')
  const issue = checkCnyMargin(prices, routes.map(r => r.check.costs)); if (issue) throw new Error(modelId + ' ' + issue)
  await tx.update(models).set({ sellInputCny: prices.input, sellOutputCny: prices.output, sellCacheReadCny: prices.cacheRead, sellCacheWriteCny: prices.cacheWrite, priceVersion: version, publicPreviewVersion: m.publicPreviewVersion === m.priceVersion ? version : m.publicPreviewVersion, updatedAt: new Date() }).where(eq(models.id, m.id))
  await tx.insert(modelPriceHistory).values({ modelRowId: m.id, version, prices, maxPromptTokens: m.maxPricedPromptTokens, changedBy: actorId })
  for (const { route, check } of routes) {
    const { id: _id, createdAt: _at, ...copy } = check
    const [next] = await tx.insert(modelPublishChecks).values({ ...copy, priceVersion: version, prices, actorId, approvedAt: new Date(), evidence: ('改价：只改售价，沿用审批 ' + check.id + '；' + check.evidence).slice(0, 1000) }).returning({ id: modelPublishChecks.id })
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
    prices[k] = c.price === null ? null : normalizeRate(c.price)
  }
  if (TOKEN_KEYS.every(k => same(prices[k], old?.[k]))) return true
  const { input, output } = prices, version = m.priceVersion + 1
  if ((input === null || output === null) && TOKEN_KEYS.some(k => prices[k] !== null)) throw new Error(m.modelId + ' 还没定过价，输入和输出的售价要一起填')
  await tx.update(models).set({ sellInputCny: input, sellOutputCny: output, sellCacheReadCny: prices.cacheRead, sellCacheWriteCny: prices.cacheWrite, priceVersion: version, publicPreviewVersion: input !== null && m.publicPreviewVersion === m.priceVersion ? version : m.publicPreviewVersion, updatedAt: new Date() }).where(eq(models.id, m.id))
  if (input !== null && output !== null) await tx.insert(modelPriceHistory).values({ modelRowId: m.id, version, prices: { ...prices, input, output }, maxPromptTokens: m.maxPricedPromptTokens, changedBy: actorId })
  return true
}
async function repriceUnits(tx: Tx, modelId: string, changes: Change[], actorId: string, liveOnly: boolean) {
  const [u] = await tx.select().from(unitModels).where(eq(unitModels.modelId, modelId)).for('update')
  if (!u || (liveOnly && u.status !== 'live')) throw new Error(modelId + ' 已下架，请重新上传核对')
  const prices = { ...u.prices }
  for (const c of changes) {
    if (prices[c.variant] === undefined || c.price === null || !same(prices[c.variant], c.expected)) throw moved(modelId)
    if (micro(prices[c.variant]) !== micro(c.price)) prices[c.variant] = normalizeRate(c.price)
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
  }
}
export async function commitPrices(id: string, actorId: string) {
  const count = await db.transaction(async tx => {
    await assertAdmin(tx, actorId)
    const [b] = await tx.select().from(memberPriceBatches).where(and(eq(memberPriceBatches.id, id), eq(memberPriceBatches.actorId, actorId))).for('update')
    if (!b || b.status !== 'preview') throw new Error('这次导入已经处理过')
    if (b.expiresAt.getTime() <= Date.now()) throw new Error('预览已过期，请重新上传')
    if (b.rows.some(r => r.errors.length)) throw new Error('还有不能导入的行，请改好表格后重新上传')
    await applyChanges(tx, b.rows.map(r => ({ modelId: r.modelId, variant: r.variant, expected: r.before.standard, price: r.after.standard })), actorId, true)
    await tx.update(memberPriceBatches).set({ status: 'committed', committedAt: new Date() }).where(eq(memberPriceBatches.id, id))
    return b.rows.length
  })
  invalidateModelCache()
  return count
}
export type PriceEdit = { modelId: string; variant: string; price: string; /** 打开页面时看到的售价，用来发现别人同时在改 */ seen: string | null }
/** 手动改价，可以一次改多个模型：没变的规格跳过，保存后马上生效；整批一起成功或一起不改。 */
export async function editPrices(edits: PriceEdit[], actorId: string) {
  const site = await siteModels(true), byModel = Map.groupBy(edits, e => e.modelId)
  const count = await db.transaction(async tx => {
    await assertAdmin(tx, actorId)
    const rows: PriceRow[] = []
    for (const [modelId, list] of byModel) {
      const m = site.get(modelId)
      if (!m) throw new Error(modelId + ' 已经不在网站上，请刷新页面')
      if (new Set(list.map(e => e.variant)).size !== list.length) throw new Error(modelId + ' 有重复的规格，请刷新页面')
      for (const e of list) {
        const now = m.specs.get(e.variant), label = m.kind === 'token' ? TOKEN_LABEL[e.variant] : e.variant
        if (!now) throw new Error(modelId + ' 的规格变过，请刷新页面')
        const { next, issue } = readEdit(e.price, now.cost, m.live)
        if (!next) throw new Error(modelId + ' ' + label + '：' + issue)
        if (!same(now.price, e.seen)) throw new Error(modelId + ' 的价格刚刚被改过，请刷新页面再改')
        if (same(next, now.price)) continue
        rows.push({ row: rows.length + 1, modelId, variant: e.variant, label, unit: m.unit, kind: m.kind, cost: now.cost, fileCost: null, before: { standard: now.price }, after: { standard: next }, errors: [], warnings: [] })
      }
    }
    if (!rows.length) throw new Error('价格没有变化')
    await applyChanges(tx, rows.map(r => ({ modelId: r.modelId, variant: r.variant, expected: r.before.standard, price: r.after.standard })), actorId)
    const now = new Date(), names = [...Map.groupBy(rows, r => r.modelId)].map(([id, l]) => id + '（' + l.map(r => r.label).join('、') + '）')
    await tx.insert(memberPriceBatches).values({ actorId, fileName: '手动修改 ' + names.slice(0, 3).join('，') + (names.length > 3 ? ' 等 ' + names.length + ' 个模型' : ''), rows, status: 'committed', expiresAt: now, committedAt: now })
    return rows.length
  })
  invalidateModelCache()
  return count
}
/** 只有最近一次改动（导入或手动修改）能撤回；之后又单独改过价的模型会让整个撤回失败，不会覆盖别人的改动。 */
export async function revertPrices(id: string, actorId: string) {
  const count = await db.transaction(async tx => {
    await assertAdmin(tx, actorId)
    const [last] = await tx.select().from(memberPriceBatches).where(eq(memberPriceBatches.status, 'committed')).orderBy(desc(memberPriceBatches.committedAt)).limit(1).for('update')
    if (!last || last.id !== id) throw new Error('只能撤回最近一次改动')
    await applyChanges(tx, last.rows.map(r => ({ modelId: r.modelId, variant: r.variant, expected: r.after.standard, price: r.before.standard })), actorId)
    await tx.update(memberPriceBatches).set({ status: 'reverted' }).where(eq(memberPriceBatches.id, id))
    return last.rows.length
  })
  invalidateModelCache()
  return count
}
export const lastPriceChange = async () => (await db.select({ id: memberPriceBatches.id, fileName: memberPriceBatches.fileName, committedAt: memberPriceBatches.committedAt }).from(memberPriceBatches).where(eq(memberPriceBatches.status, 'committed')).orderBy(desc(memberPriceBatches.committedAt)).limit(1))[0] ?? null
