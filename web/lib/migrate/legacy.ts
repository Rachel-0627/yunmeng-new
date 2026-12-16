/**
 * 3C 旧站（美元计价 Router）用户、API Key 与余额迁移。
 *
 * - 只读旧库：读取 users、credit_ledger(delta_micro_usd)、api_keys(daily_limit_micro_usd)。
 * - 用户保留原 ID、邮箱、密码哈希（老用户可用原密码登录）；角色一律迁为普通用户（管理员请用 ops:grant 重新授权）。
 * - 余额 = 旧流水合计（微美元）× 汇率 → 微人民币，向下取整；以一条 adjustment 流水入账（ref_type=legacy_migration），重复执行不会重复入账。
 * - API Key 保留哈希（老用户原 Key 继续可用），分组按映射改名；映射不到的分组迁为禁用。
 * - 默认演练（只出报告不写库），apply 才写入；每个用户单独事务。
 */
import { and, eq } from 'drizzle-orm'
import type postgres from 'postgres'
import { db } from '../db'
import { users, apiKeys, creditLedger } from '../db/schema'

export type LegacyReport = { users: number; created: number; existing: number; conflicts: string[]; credited: number; creditedMicroCny: number; keys: number; keysDisabled: number; skippedKeys: number }

export function parseRate(rate: string) {
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(rate) || Number(rate) <= 0) throw new Error('汇率须为正数，最多 4 位小数（如 7.2）')
  const [w, f = ''] = rate.split('.')
  return BigInt(w) * BigInt(10000) + BigInt((f + '0000').slice(0, 4))
}
export function usdToCny(microUsd: number, rateScaled: bigint) {
  if (!Number.isSafeInteger(microUsd) || microUsd <= 0) return 0
  return Number(BigInt(microUsd) * rateScaled / BigInt(10000))
}
export function parseGroupMap(raw: string) {
  const map = new Map<string, string>()
  for (const pair of raw.split(',').map(s => s.trim()).filter(Boolean)) {
    const [from, to] = pair.split(':').map(s => s.trim())
    if (!from || !to || !/^[a-z][a-z0-9-]{0,31}$/.test(to)) throw new Error('分组映射格式：旧分组:新分组,…')
    map.set(from, to)
  }
  return map
}

type LegacyUser = { id: string; email: string; password_hash: string | null; email_verified_at: Date | null; status: string; created_at: Date }
type LegacyKey = { id: string; user_id: string; name: string; product_group: string; key_hash: string; key_prefix: string | null; daily_limit_micro_usd: string | null; status: string; created_at: Date; last_used_at: Date | null }

export async function migrateLegacy(source: postgres.Sql, opts: { rate: string; groupMap: Map<string, string>; apply: boolean; log?: (line: string) => void }): Promise<LegacyReport> {
  const rate = parseRate(opts.rate)
  const log = opts.log ?? (() => {})
  const report: LegacyReport = { users: 0, created: 0, existing: 0, conflicts: [], credited: 0, creditedMicroCny: 0, keys: 0, keysDisabled: 0, skippedKeys: 0 }
  const legacyUsers = await source<LegacyUser[]>`select id, email, password_hash, email_verified_at, status, created_at from users order by created_at`
  const balances = new Map((await source<{ user_id: string; total: string }[]>`select user_id, coalesce(sum(delta_micro_usd),0)::text as total from credit_ledger group by user_id`).map(r => [r.user_id, Number(r.total)]))
  const legacyKeys = await source<LegacyKey[]>`select id, user_id, name, product_group, key_hash, key_prefix, daily_limit_micro_usd::text, status, created_at, last_used_at from api_keys`
  for (const u of legacyUsers) {
    report.users++
    const email = u.email.trim().toLowerCase()
    const [byEmail] = await db.select({ id: users.id }).from(users).where(eq(users.email, email))
    if (byEmail && byEmail.id !== u.id) { report.conflicts.push(email); log('冲突：' + email + ' 已被新站其它账号使用，跳过'); continue }
    const microUsd = balances.get(u.id) ?? 0
    const micro = usdToCny(microUsd, rate)
    const keys = legacyKeys.filter(k => k.user_id === u.id)
    if (byEmail) report.existing++; else report.created++
    if (!opts.apply) {
      if (micro > 0) { report.credited++; report.creditedMicroCny += micro }
      report.keys += keys.length; report.keysDisabled += keys.filter(k => !opts.groupMap.has(k.product_group)).length
      continue
    }
    await db.transaction(async tx => {
      if (!byEmail) await tx.insert(users).values({ id: u.id, email, passwordHash: u.password_hash, emailVerifiedAt: u.email_verified_at, status: u.status === 'suspended' ? 'suspended' : 'active', role: 'user', createdAt: u.created_at })
      await tx.select({ id: users.id }).from(users).where(eq(users.id, u.id)).for('update')
      if (micro > 0) {
        const [done] = await tx.select({ id: creditLedger.id }).from(creditLedger).where(and(eq(creditLedger.userId, u.id), eq(creditLedger.refType, 'legacy_migration'), eq(creditLedger.refId, u.id)))
        if (!done) {
          const usd = (microUsd / 1e6).toFixed(6)
          await tx.insert(creditLedger).values({ userId: u.id, deltaMicroCny: micro, type: 'adjustment', refType: 'legacy_migration', refId: u.id, note: '旧站余额 USD ' + usd + ' × ' + opts.rate })
          report.credited++; report.creditedMicroCny += micro
        }
      }
      for (const k of keys) {
        const [exists] = await tx.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.keyHash, k.key_hash))
        if (exists) { report.skippedKeys++; continue }
        const group = opts.groupMap.get(k.product_group)
        const limit = k.daily_limit_micro_usd === null ? null : usdToCny(Number(k.daily_limit_micro_usd), rate)
        await tx.insert(apiKeys).values({ id: k.id, userId: u.id, name: k.name, productGroup: group ?? k.product_group, keyHash: k.key_hash, keyPrefix: k.key_prefix, dailyLimitMicroCny: limit, status: group && k.status === 'active' ? 'active' : 'disabled', createdAt: k.created_at, lastUsedAt: k.last_used_at })
        report.keys++; if (!group) report.keysDisabled++
      }
    })
  }
  return report
}
