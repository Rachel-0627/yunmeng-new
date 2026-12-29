/**
 * 3C 卡密充值。
 * 格式 YM-XXXX-XXXX-XXXX-XXXX（Crockford Base32，80 位随机），去掉易混字符；输入时忽略大小写、空格和连字符。
 * 也接受老站迁来的 32 位十六进制卡号。库里只存 SHA-256 与尾号。兑换在用户锁内：校验 → 标记已用 → 写充值流水，同一事务，重复兑换只成功一次。
 */
import { createHash, randomBytes } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { db } from '../db'
import { users, creditLedger } from '../db/schema'
import { redeemBatches, redeemCodes } from '../db/schema-redeem'

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export function normalizeCode(input: string) {
  const s = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return s.startsWith('YM') ? s.slice(2) : s
}
/** 老站 new-api 的兑换码是 32 位十六进制，迁过来的未使用卡密按原卡号兑换（见 lib/migrate/newapi-cards.ts）。 */
const LEGACY_HEX = /^[0-9a-f]{32}$/
export function legacyCodeBody(input: string): string | null {
  const raw = input.replace(/\s/g, '').toLowerCase()
  return LEGACY_HEX.test(raw) ? raw : null
}
export function hashCode(input: string) {
  const legacy = legacyCodeBody(input)
  if (legacy) return createHash('sha256').update('yunmeng-redeem-legacy:' + legacy).digest('hex')
  const body = normalizeCode(input)
  if (!/^[0-9A-HJKMNP-TV-Z]{16}$/.test(body)) throw new Error('卡密格式不正确')
  return createHash('sha256').update('yunmeng-redeem:' + body).digest('hex')
}
export function generateCode() {
  const bytes = randomBytes(10)
  let bits = BigInt(0); for (const b of bytes) bits = (bits << BigInt(8)) | BigInt(b)
  let body = ''; for (let i = 0; i < 16; i++) { body = ALPHABET[Number(bits & BigInt(31))] + body; bits >>= BigInt(5) }
  return 'YM-' + body.match(/.{4}/g)!.join('-')
}
export function yuanToMicro(yuan: string) {
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(yuan.trim())) throw new Error('面额须为 0.01–9999999 元，最多两位小数')
  const [w, f = ''] = yuan.trim().split('.')
  const micro = Number(BigInt(w) * BigInt(1_000_000) + BigInt((f + '00').slice(0, 2)) * BigInt(10_000))
  if (micro <= 0) throw new Error('面额须大于 0')
  return micro
}

export async function createBatch(input: { amountYuan: string; count: number; note: string; expiresAt: Date | null; actorId: string }) {
  if (!Number.isSafeInteger(input.count) || input.count < 1 || input.count > 1000) throw new Error('数量须为 1–1000')
  if (input.expiresAt && input.expiresAt.getTime() <= Date.now()) throw new Error('有效期须晚于现在')
  const amount = yuanToMicro(input.amountYuan)
  const codes = Array.from({ length: input.count }, generateCode)
  if (new Set(codes).size !== codes.length) throw new Error('生成冲突，请重试')
  const batch = await db.transaction(async tx => {
    const [actor] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, input.actorId), eq(users.role, 'admin'), eq(users.status, 'active')))
    if (!actor) throw new Error('未授权')
    const [b] = await tx.insert(redeemBatches).values({ amountMicroCny: amount, count: input.count, note: input.note.trim().slice(0, 100), expiresAt: input.expiresAt, createdBy: input.actorId }).returning()
    await tx.insert(redeemCodes).values(codes.map(c => ({ batchId: b.id, codeHash: hashCode(c), last4: c.slice(-4), amountMicroCny: amount, expiresAt: input.expiresAt })))
    return b
  })
  return { batch, codes }
}

export async function redeemCode(userId: string, input: string) {
  const hash = hashCode(input)
  return db.transaction(async tx => {
    const [user] = await tx.select({ id: users.id, status: users.status }).from(users).where(eq(users.id, userId)).for('update')
    if (!user || user.status !== 'active') throw new Error('账号不可用')
    const [code] = await tx.select().from(redeemCodes).where(eq(redeemCodes.codeHash, hash)).for('update')
    // 不区分「不存在」与「已作废」，减少探测信息。
    if (!code || code.status === 'void') throw new Error('卡密无效')
    if (code.status === 'redeemed') throw new Error(code.redeemedBy === userId ? '该卡密你已兑换过' : '卡密已被使用')
    if (code.expiresAt && code.expiresAt.getTime() <= Date.now()) throw new Error('卡密已过期')
    const now = new Date()
    const [updated] = await tx.update(redeemCodes).set({ status: 'redeemed', redeemedBy: userId, redeemedAt: now }).where(and(eq(redeemCodes.id, code.id), eq(redeemCodes.status, 'unused'))).returning({ id: redeemCodes.id })
    if (!updated) throw new Error('卡密已被使用')
    await tx.insert(creditLedger).values({ userId, deltaMicroCny: code.amountMicroCny, type: 'topup', refType: 'redeem_code', refId: code.id, note: '卡密 ****' + code.last4 })
    return { amountMicroCny: code.amountMicroCny }
  })
}

export async function voidBatch(batchId: string, actorId: string) {
  return db.transaction(async tx => {
    const [actor] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, actorId), eq(users.role, 'admin'), eq(users.status, 'active')))
    if (!actor) throw new Error('未授权')
    const rows = await tx.update(redeemCodes).set({ status: 'void' }).where(and(eq(redeemCodes.batchId, batchId), eq(redeemCodes.status, 'unused'))).returning({ id: redeemCodes.id })
    return rows.length
  })
}

export async function batchSummaries() {
  return db.select({ id: redeemBatches.id, amount: redeemBatches.amountMicroCny, count: redeemBatches.count, note: redeemBatches.note, expiresAt: redeemBatches.expiresAt, createdAt: redeemBatches.createdAt,
    redeemed: sql<number>`count(*) filter (where ${redeemCodes.status}='redeemed')::int`, voided: sql<number>`count(*) filter (where ${redeemCodes.status}='void')::int`, expired: sql<number>`count(*) filter (where ${redeemCodes.status}='unused' and ${redeemCodes.expiresAt} <= now())::int` })
    .from(redeemBatches).leftJoin(redeemCodes, eq(redeemCodes.batchId, redeemBatches.id)).groupBy(redeemBatches.id).orderBy(sql`${redeemBatches.createdAt} desc`).limit(200)
}

/** 全部卡密的汇总（不受列表条数限制）。没兑换但已过有效期的单独算，不会再有人兑换。 */
export async function cardTotals() {
  const kind = sql<string>`case when ${redeemCodes.status} = 'unused' and ${redeemCodes.expiresAt} <= now() then 'expired' else ${redeemCodes.status} end`
  const rows = await db.select({ kind, n: sql<number>`count(*)::int`, micro: sql<string>`coalesce(sum(${redeemCodes.amountMicroCny}),0)` }).from(redeemCodes).groupBy(sql`1`)
  const of = (k: string) => { const r = rows.find(x => x.kind === k); return { count: r?.n ?? 0, micro: Number(r?.micro ?? 0) } }
  return { unused: of('unused'), redeemed: of('redeemed'), expired: of('expired'), void: of('void') }
}
