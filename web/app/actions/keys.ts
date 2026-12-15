'use server'
/**
 * API Key 管理。
 *
 * ⚠️ 明文 key **只在创建时返回这一次**,库里只存 SHA-256。
 *    用户没存下来就只能重新建一把 —— 这是有意的,不是缺陷。
 */
import { revalidatePath } from 'next/cache'
import { and, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/lib/db'
import { revokeKey } from '@/lib/db/queries/keys'
import { apiKeys } from '@/lib/db/schema'
import { getCurrentUser } from '@/lib/auth'
import { generateKey } from '@/lib/keys'
import { logger } from '@/lib/logger'
import { checkRate } from '@/lib/rate-limit'
import { liveGroups } from '@/lib/pricing/groups'
import { listKeyModels } from '@/lib/gateway/key-info'
import { env } from '@/lib/env'

/** 用户客户端连接的接口地址：YUNMENG_API_ORIGIN（独立 API 域名时）否则站点地址。 */
const apiOrigin = () => (process.env.YUNMENG_API_ORIGIN || env.APP_URL).replace(/\/+$/, '')

/** 一个账号最多几把 key,防止刷爆 */
const MAX_KEYS_PER_USER = 20
// 3B：公开网关开关（YUNMENG_PUBLIC_GATEWAY=on）打开后才允许创建密钥。
const realApiEnabled = (): boolean => process.env.YUNMENG_PUBLIC_GATEWAY === 'on'

export type CreateKeyState =
  | { ok: true; plaintext: string; name: string; group: string; origin: string; protocol: 'openai' | 'anthropic'; models: string[] }
  | { ok: false; error: string }
  | undefined

const NameSchema = z
  .string()
  .trim()
  .min(1, { error: '请填写密钥名称' })
  .max(60, { error: '名称最多 60 个字' })

export async function createKey(_prev: CreateKeyState, formData: FormData): Promise<CreateKeyState> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: '请重新登录' }

  if (!realApiEnabled()) return { ok: false, error: '真实 API 未开放，暂不创建密钥。' }
  const parsed = NameSchema.safeParse(formData.get('name'))
  if (!parsed.success) {
    return { ok: false, error: z.flattenError(parsed.error).formErrors[0] ?? '名称无效' }
  }

  // 分组必须是当前可购买的,不能靠前端传什么就信什么
  const groups = await liveGroups()
  const requested = String(formData.get('group') ?? groups[0]?.id ?? 'claude')
  const group = groups.find((g) => g.id === requested)
  if (!group) return { ok: false, error: '该模型分组当前不可用' }

  const gate = await checkRate(`createkey:${user.id}`, 10, 60 * 60)
  if (!gate.ok) return { ok: false, error: '创建过于频繁，请稍后再试' }

  try {
    const existing = await db.select({ id: apiKeys.id }).from(apiKeys).where(and(eq(apiKeys.userId, user.id),ne(apiKeys.status,'deleted')))
    if (existing.length >= MAX_KEYS_PER_USER) {
      return { ok: false, error: `最多 ${MAX_KEYS_PER_USER} 把密钥，请先删除不用的` }
    }

    const k = generateKey()
    await db.insert(apiKeys).values({
      userId: user.id,
      name: parsed.data,
      productGroup: group.id,
      keyHash: k.hash,
      keyPrefix: k.display,
      status: 'active',
    })
    logger.info('创建 API key', { userId: user.id, group: group.id })
    revalidatePath('/dashboard/keys')
    // 明文只此一次
    let models: string[] = []
    try { models = (await listKeyModels(group.id)).map((m) => m.id) } catch { /* 列表失败不影响建 key */ }
    return { ok: true, plaintext: k.plaintext, name: parsed.data, group: group.displayName, origin: apiOrigin(), protocol: group.protocol, models }
  } catch (e) {
    logger.error('创建 key 失败', { userId: user.id, detail: e instanceof Error ? e.message : String(e) })
    return { ok: false, error: '创建失败，请重试' }
  }
}

/** 删除。只能删自己的 —— where 里带 userId,不靠前端传的 id 可信。 */
export async function deleteKey(formData: FormData): Promise<void> {
  const user = await getCurrentUser()
  if (!user) return
  const id = String(formData.get('id') ?? '')
  if (!z.uuid().safeParse(id).success) return

  await revokeKey(user.id,id)
  logger.info('删除 API key', { userId: user.id })
  revalidatePath('/dashboard/keys')
}

/** 启用/禁用。禁用后网关立刻拒绝该 key(findActiveKeyByHash 只查 active)。 */
export async function toggleKey(formData: FormData): Promise<void> {
  const user = await getCurrentUser()
  if (!user) return
  const id = String(formData.get('id') ?? '')
  const next = formData.get('next') === 'active' ? 'active' : 'disabled'
  if (!z.uuid().safeParse(id).success) return

  await db
    .update(apiKeys)
    .set({ status: next })
    .where(and(eq(apiKeys.id, id), eq(apiKeys.userId, user.id),ne(apiKeys.status,'deleted')))
  logger.info('切换 API key 状态', { userId: user.id, status: next })
  revalidatePath('/dashboard/keys')
}
