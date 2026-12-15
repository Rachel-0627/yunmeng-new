/**
 * 从老站 new-api（yunmengapi.com，按人民币运营）迁移用户与余额。
 *
 * - 只读旧库 users 表；跳过已删除（deleted_at 非空）的用户。
 * - 保留邮箱和 bcrypt 密码哈希（老用户用原密码登录，见 lib/auth/password.ts），角色一律迁为普通用户。
 * - 余额：老站把后台的「$」当人民币用，500000 额度 = ¥1，即 1 额度 = 2 微元，不需要汇率。
 * - API Key 由 newapi-keys.ts 另行迁移（老用户原密钥继续可用）。
 * - 没有邮箱的用户无法用邮箱登录新站，跳过并在报告中列出用户名。
 * - 幂等：按 users.newapi_user_id 找已迁用户（邮箱被新站其它账号占用则跳过并报告）；余额以 ref_type=newapi_migration、ref_id=老站 ID 入账一次。
 * - 默认演练（只出报告不写库），apply 才写入；每个用户单独事务。
 */
import { and, eq, or } from 'drizzle-orm'
import type postgres from 'postgres'
import { db } from '../db'
import { users, creditLedger } from '../db/schema'

export const QUOTA_PER_YUAN = 500_000
/** 老站额度 → 微元（1 额度 = 2 微元，整数无误差）。负数或非法值按 0。 */
export function quotaToMicroCny(quota: number) {
  if (!Number.isSafeInteger(quota) || quota <= 0) return 0
  return quota * (1_000_000 / QUOTA_PER_YUAN)
}

export type NewapiReport = { users: number; created: number; existing: number; noEmail: string[]; conflicts: string[]; credited: number; creditedMicroCny: number; migratableIds: number[] }
type OldUser = { id: number; username: string; password: string; email: string | null; status: number; quota: number; created_at: string | null }

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{1,63}$/

export async function migrateNewapi(source: postgres.Sql, opts: { apply: boolean; log?: (line: string) => void }): Promise<NewapiReport> {
  const log = opts.log ?? (() => {})
  const report: NewapiReport = { users: 0, created: 0, existing: 0, noEmail: [], conflicts: [], credited: 0, creditedMicroCny: 0, migratableIds: [] }
  const old = await source<OldUser[]>`select id::int as id, username, password, email, status::int as status, quota::float8 as quota, created_at::text from users where deleted_at is null order by id`
  for (const u of old) {
    report.users++
    const email = (u.email ?? '').trim().toLowerCase()
    if (!EMAIL_RE.test(email)) { report.noEmail.push(u.username); log('无邮箱：' + u.username + '，跳过'); continue }
    const found = await db.select({ id: users.id, newapiUserId: users.newapiUserId }).from(users).where(or(eq(users.newapiUserId, u.id), eq(users.email, email)))
    // 邮箱已被新站其它账号占用 → 跳过，避免把余额记到别人头上
    const mine = found.find(f => f.newapiUserId === u.id)
    if (!mine && found.length) { report.conflicts.push(email); log('冲突：' + email + ' 已被新站其它账号使用，跳过'); continue }
    report.migratableIds.push(u.id)
    const micro = quotaToMicroCny(Number(u.quota))
    if (mine) report.existing++; else report.created++
    if (!opts.apply) {
      if (micro > 0) { report.credited++; report.creditedMicroCny += micro }
      continue
    }
    await db.transaction(async tx => {
      let userId = mine?.id
      if (!userId) {
        const createdAt = u.created_at && Number(u.created_at) > 0 ? new Date(Number(u.created_at) * 1000) : new Date()
        const [row] = await tx.insert(users).values({ email, passwordHash: u.password || null, newapiUserId: u.id, status: u.status === 1 ? 'active' : 'suspended', role: 'user', createdAt }).returning({ id: users.id })
        userId = row.id
      }
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update')
      if (micro > 0) {
        const [done] = await tx.select({ id: creditLedger.id }).from(creditLedger).where(and(eq(creditLedger.userId, userId), eq(creditLedger.refType, 'newapi_migration'), eq(creditLedger.refId, String(u.id))))
        if (!done) {
          await tx.insert(creditLedger).values({ userId, deltaMicroCny: micro, type: 'adjustment', refType: 'newapi_migration', refId: String(u.id), note: '老站余额 ' + u.quota + ' 额度 = ¥' + (micro / 1e6).toFixed(2) })
          report.credited++; report.creditedMicroCny += micro
        }
      }
    })
  }
  return report
}
