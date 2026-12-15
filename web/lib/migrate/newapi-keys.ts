/**
 * 从老站 new-api 迁移 API 密钥（tokens 表），让老用户原来的 sk- 密钥在新站继续可用。
 *
 * - 新站库里只存 SHA-256：老站库里存的是明文 key（不带 sk-），这里按 "sk-" + key 算哈希入库，
 *   新站不保存明文。用户请求时带 sk-xxx（或老站也接受的不带 sk- 的 48 位串）都能匹配，见 lib/keys.ts。
 * - 只迁"主人已迁到新站"的密钥（按 users.newapi_user_id 找主人）；跳过已删除的密钥。
 * - 分组：老站分组 → 新站产品分组，用 groupMap 指定（如 Claude专属:claude）。映射不到的照样迁，
 *   但状态为禁用、分组记老站原名，方便以后在后台改分组后再启用。
 * - 老站的额度上限、模型限制、IP 白名单新站没有对应功能，不迁，只在报告里计数。
 * - 幂等：按 api_keys.newapi_token_id 判断已迁，重复执行不会重复插入。
 */
import { eq, inArray } from 'drizzle-orm'
import type postgres from 'postgres'
import { db } from '../db'
import { users, apiKeys } from '../db/schema'
import { hashKey } from '../keys'

export type NewapiKeyReport = {
  keys: number; created: number; existing: number; active: number; disabled: number
  noOwner: number; hashConflicts: number; byGroup: Record<string, number>
  quotaLimitedDropped: number; modelLimitedDropped: number; ipLimitedDropped: number
}
type OldToken = { id: number; user_id: number; key: string; status: number; name: string | null; created_time: string | null; accessed_time: string | null; expired_time: string | null; unlimited_quota: boolean | null; model_limits_enabled: boolean | null; allow_ips: string | null; group: string | null }

const KEY_RE = /^[A-Za-z0-9]{16,128}$/
const toDate = (sec: string | null) => (sec && Number(sec) > 0 ? new Date(Number(sec) * 1000) : null)
/** 老站空分组表示"跟随用户分组"，老站用户全是 default */
export const oldGroupName = (g: string | null) => (g ?? '').trim() || 'default'

export function oldKeyActive(t: Pick<OldToken, 'status' | 'expired_time'>, nowSec = Math.floor(Date.now() / 1000)) {
  const exp = Number(t.expired_time ?? -1)
  return Number(t.status) === 1 && (exp === -1 || exp > nowSec)
}

/**
 * @param migratableUserIds 演练时用：会被迁到新站的老用户 ID（此时新站还没有这些用户）。
 *                          正式执行时按新站 users.newapi_user_id 查主人。
 */
export async function migrateNewapiKeys(source: postgres.Sql, opts: { apply: boolean; groupMap: Map<string, string>; migratableUserIds: Set<number>; log?: (line: string) => void }): Promise<NewapiKeyReport> {
  const log = opts.log ?? (() => {})
  const r: NewapiKeyReport = { keys: 0, created: 0, existing: 0, active: 0, disabled: 0, noOwner: 0, hashConflicts: 0, byGroup: {}, quotaLimitedDropped: 0, modelLimitedDropped: 0, ipLimitedDropped: 0 }
  const tokens = await source<OldToken[]>`select id::int as id, user_id::int as user_id, key, status::int as status, name, created_time::text, accessed_time::text, expired_time::text, unlimited_quota, model_limits_enabled, allow_ips, "group" from tokens where deleted_at is null order by id`
  const owners = new Map<number, string>()
  if (opts.apply) {
    const ids = [...new Set(tokens.map(t => t.user_id))]
    for (let i = 0; i < ids.length; i += 500) {
      const rows = await db.select({ id: users.id, oldId: users.newapiUserId }).from(users).where(inArray(users.newapiUserId, ids.slice(i, i + 500)))
      for (const row of rows) if (row.oldId != null) owners.set(row.oldId, row.id)
    }
  }
  for (const t of tokens) {
    r.keys++
    const owner = opts.apply ? owners.get(t.user_id) : opts.migratableUserIds.has(t.user_id) ? 'dry-run' : undefined
    if (!owner || !KEY_RE.test(t.key ?? '')) { r.noOwner++; continue }
    const group = oldGroupName(t.group)
    r.byGroup[group] = (r.byGroup[group] ?? 0) + 1
    const mapped = opts.groupMap.get(group)
    const active = Boolean(mapped) && oldKeyActive(t)
    if (!t.unlimited_quota) r.quotaLimitedDropped++
    if (t.model_limits_enabled) r.modelLimitedDropped++
    if ((t.allow_ips ?? '').trim()) r.ipLimitedDropped++
    const plaintext = 'sk-' + t.key
    const keyHash = hashKey(plaintext)
    if (!opts.apply) { r.created++; if (active) r.active++; else r.disabled++; continue }
    const [done] = await db.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.newapiTokenId, t.id))
    if (done) { r.existing++; continue }
    const [clash] = await db.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.keyHash, keyHash))
    if (clash) { r.hashConflicts++; log('密钥哈希冲突（老站 token ' + t.id + '），跳过'); continue }
    await db.insert(apiKeys).values({
      userId: owner, name: (t.name ?? '').trim().slice(0, 100) || '老站密钥', productGroup: mapped ?? group,
      newapiTokenId: t.id, keyHash, keyPrefix: 'sk-' + t.key.slice(0, 4) + '…' + t.key.slice(-4),
      status: active ? 'active' : 'disabled', createdAt: toDate(t.created_time) ?? new Date(), lastUsedAt: toDate(t.accessed_time),
    })
    r.created++; if (active) r.active++; else r.disabled++
  }
  return r
}
