/**
 * 重新生成、取回 API Key 的核心逻辑（服务端 action 与测试共用）。
 * 同一行换新密钥：名称、分组、状态、每日额度不变，旧密钥立即失效，lastUsedAt 清空。
 * 只能改自己的（where 带 userId）；更新条件带旧哈希，重复点击/并发时只有第一次生效；
 * 分组不在当前可用分组里（老站迁来还没选分组）的拒绝。
 */
import { and, eq } from 'drizzle-orm'
import { db } from './db'
import { apiKeys } from './db/schema'
import { generateKey } from './keys'
import { openUserKey, sealUserKey } from './key-vault'

export type RegenerateResult =
  | { ok: true; plaintext: string; name: string; groupId: string; saved: boolean }
  | { ok: false; error: string }

/** shownPrefix：页面上显示的旧密钥前后缀。和库里不一致说明已在别处/上一次点击里换过，拒绝，防止重复点击连换两次。 */
export async function regenerateUserKey(userId: string, keyId: string, liveGroupIds: string[], shownPrefix: string): Promise<RegenerateResult> {
  const [k] = await db.select().from(apiKeys).where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId)))
  if (!k) return { ok: false, error: '密钥不存在' }
  if ((k.keyPrefix ?? '') !== shownPrefix) return { ok: false, error: '密钥刚刚已被更新，请刷新页面' }
  if (!liveGroupIds.includes(k.productGroup)) return { ok: false, error: '这把密钥还没有可用分组，请先「选分组并启用」' }
  const next = generateKey(), keyCipher = sealUserKey(next.plaintext)
  const updated = await db.update(apiKeys)
    .set({ keyHash: next.hash, keyPrefix: next.display, keyCipher, lastUsedAt: null })
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId), eq(apiKeys.keyHash, k.keyHash)))
    .returning({ id: apiKeys.id })
  if (updated.length === 0) return { ok: false, error: '密钥刚刚已被更新，请刷新页面' }
  return { ok: true, plaintext: next.plaintext, name: k.name, groupId: k.productGroup, saved: keyCipher !== null }
}

/** 取回自己的完整密钥（再次复制、导入）。只限启用中、分组可用的；旧密钥没有存密文，只能重新生成。 */
export async function revealUserKey(userId: string, keyId: string, liveGroupIds: string[]): Promise<RegenerateResult> {
  const [k] = await db.select().from(apiKeys).where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId)))
  if (!k) return { ok: false, error: '密钥不存在' }
  if (k.status !== 'active' || !liveGroupIds.includes(k.productGroup)) return { ok: false, error: '这把密钥没有启用，请先启用' }
  const plaintext = openUserKey(k)
  if (!plaintext) return { ok: false, error: '这把密钥没有保存完整内容，不能再次复制，请重新生成' }
  return { ok: true, plaintext, name: k.name, groupId: k.productGroup, saved: true }
}
