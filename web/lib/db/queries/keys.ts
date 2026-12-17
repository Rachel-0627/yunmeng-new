/** API Key 查询。网关热路径,保持轻。 */
import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { db } from '../index'
import { apiKeys, users, type ApiKey, type User } from '../schema'

export type KeyWithUser = { key: ApiKey; user: User }

/** 网关鉴权用:按哈希查 key + 它的主人。禁用的 key 和封禁的用户都查不出来。 */
export async function findActiveKeyByHash(hash: string): Promise<KeyWithUser | null> {
  const [row] = await db
    .select({ key: apiKeys, user: users })
    .from(apiKeys)
    .innerJoin(users, eq(apiKeys.userId, users.id))
    .where(and(eq(apiKeys.keyHash, hash), eq(apiKeys.status, 'active'), eq(users.status, 'active')))
    .limit(1)
  return row ?? null
}

export async function listKeys(userId: string): Promise<ApiKey[]> {
  return db.select().from(apiKeys).where(eq(apiKeys.userId, userId)).orderBy(desc(apiKeys.createdAt))
}

export async function touchKeyUsed(keyId: string): Promise<void> {
  await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, keyId))
}

/** 老站迁来、还没选分组的 key（迁移时一律禁用，由用户在控制台选分组后启用）。只返回是/否，不泄露其它信息。 */
export async function isUnpickedLegacyKey(hash: string): Promise<boolean> {
  const [row] = await db
    .select({ id: apiKeys.id })
    .from(apiKeys)
    .innerJoin(users, eq(apiKeys.userId, users.id))
    .where(and(eq(apiKeys.keyHash, hash), eq(apiKeys.status, 'disabled'), isNotNull(apiKeys.newapiTokenId), eq(users.status, 'active')))
    .limit(1)
  return Boolean(row)
}
export const LEGACY_KEY_MESSAGE = '这是老站迁移来的密钥，需要先选择分组才能使用：请登录 yunmengapi.com → API 密钥 → 选择分组并启用'
