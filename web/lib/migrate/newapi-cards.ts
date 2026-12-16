/**
 * 从老站 new-api 迁移「没用过的兑换码」（redemptions 表），原卡号在新站照样能兑换。
 *
 * - 只迁 status=1（未使用）、未删除、未过期的；已用、已禁用的不迁。
 * - 新站只存哈希与尾号（同新站卡密），哈希规则见 lib/billing/redeem.ts 的 hashCode（老卡号走 legacy 分支）。
 * - 面额：500000 额度 = ¥1（同用户余额迁移）。老站有过期时间的照搬。
 * - 每种面额一个批次，备注「老站迁移的未使用卡密」，批次创建人是新站任一管理员账号。
 * - 幂等：按卡号哈希判断已迁，重复执行不会重复插入；卡号明文不进日志和报告。
 */
import { and, eq, inArray } from 'drizzle-orm'
import type postgres from 'postgres'
import { db } from '../db'
import { users } from '../db/schema'
import { redeemBatches, redeemCodes } from '../db/schema-redeem'
import { hashCode, legacyCodeBody } from '../billing/redeem'
import { quotaToMicroCny } from './newapi'

export type NewapiCardReport = { unused: number; created: number; existing: number; invalid: number; totalYuan: string }
type OldCode = { key: string; quota: number; expired_time: string | null }

export async function migrateNewapiCards(source: postgres.Sql, opts: { apply: boolean; log?: (m: string) => void }): Promise<NewapiCardReport> {
  const nowSec = Math.floor(Date.now() / 1000)
  const old = await source<OldCode[]>`select trim(key) as key, quota::float8 as quota, expired_time::text from redemptions where deleted_at is null and status = 1 and (expired_time is null or expired_time = 0 or expired_time > ${nowSec}) order by id`
  const report: NewapiCardReport = { unused: old.length, created: 0, existing: 0, invalid: 0, totalYuan: '0.00' }
  const rows = old.flatMap(c => {
    const body = legacyCodeBody(c.key), amount = quotaToMicroCny(Number(c.quota))
    if (!body || amount <= 0) { report.invalid++; return [] }
    const exp = c.expired_time && Number(c.expired_time) > 0 ? new Date(Number(c.expired_time) * 1000) : null
    return [{ codeHash: hashCode(body), last4: body.slice(-4), amountMicroCny: amount, expiresAt: exp }]
  })
  const have = rows.length ? new Set((await db.select({ h: redeemCodes.codeHash }).from(redeemCodes).where(inArray(redeemCodes.codeHash, rows.map(r => r.codeHash)))).map(r => r.h)) : new Set<string>()
  const todo = rows.filter(r => !have.has(r.codeHash))
  report.existing = rows.length - todo.length
  report.totalYuan = (todo.reduce((s, r) => s + r.amountMicroCny, 0) / 1e6).toFixed(2)
  if (!opts.apply || !todo.length) { report.created = opts.apply ? 0 : todo.length; return report }
  const [admin] = await db.select({ id: users.id }).from(users).where(and(eq(users.role, 'admin'), eq(users.status, 'active'))).limit(1)
  if (!admin) throw new Error('新站还没有管理员账号，无法创建卡密批次')
  // 后台卡密页按批次显示面额，所以每种面额一个批次
  const byAmount = new Map<number, typeof todo>()
  for (const r of todo) byAmount.set(r.amountMicroCny, [...(byAmount.get(r.amountMicroCny) ?? []), r])
  await db.transaction(async tx => {
    for (const [amount, list] of byAmount) {
      const [b] = await tx.insert(redeemBatches).values({ amountMicroCny: amount, count: list.length, note: '老站迁移的未使用卡密', expiresAt: null, createdBy: admin.id }).returning()
      await tx.insert(redeemCodes).values(list.map(r => ({ ...r, batchId: b.id }))).onConflictDoNothing()
    }
  })
  report.created = todo.length
  opts.log?.(`卡密：迁入 ${todo.length} 张，合计 ¥${report.totalYuan}`)
  return report
}
