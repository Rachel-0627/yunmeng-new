/**
 * 重新生成 API Key 的核心逻辑（服务端 action 与测试共用）。
 * 同一行换新密钥：名称、分组、状态、每日额度不变，旧密钥立即失效，lastUsedAt 清空。
 * 只能改自己的（where 带 userId）；更新条件带旧哈希，重复点击/并发时只有第一次生效；
 * 分组不在当前可用分组里（老站迁来还没选分组）的拒绝。
 */
import { and, eq } from 'drizzle-orm'
import { db } from './db'
import { apiKeys } from './db/schema'
import { generateKey } from './keys'

export type RegenerateResult =
  | { ok: true; plaintext: string; name: string; groupId: string }
  | { ok: false; error: string }

/** shownPrefix：页面上显示的旧密钥前后缀。和库里不一致说明已在别处/上一次点击里换过，拒绝，防止重复点击连换两次。 */
export async function regenerateUserKey(userId: string, keyId: string, liveGroupIds: string[], shownPrefix: string): Promise<RegenerateResult> {
  const [k] = await db.select().from(apiKeys).where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId)))
  if (!k) return { ok: false, error: '密钥不存在' }
  if ((k.keyPrefix ?? '') !== shownPrefix) return { ok: false, error: '密钥刚刚已被更新，请刷新页面' }
  if (!liveGroupIds.includes(k.productGroup)) return { ok: false, error: '这把密钥还没有可用分组，请先「选分组并启用」' }
  const next = generateKey()
  const updated = await db.update(apiKeys)
    .set({ keyHash: next.hash, keyPrefix: next.display, lastUsedAt: null })
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId), eq(apiKeys.keyHash, k.keyHash)))
    .returning({ id: apiKeys.id })
  if (updated.length === 0) return { ok: false, error: '密钥刚刚已被更新，请刷新页面' }
  return { ok: true, plaintext: next.plaintext, name: k.name, groupId: k.productGroup }
}
