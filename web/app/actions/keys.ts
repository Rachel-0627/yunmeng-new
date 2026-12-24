'use server'
/**
 * API Key 管理。
 *
 * 鉴权只用 SHA-256;另存一份密文(lib/key-vault.ts)供本人再次复制、导入,取回见 key-regenerate.ts 的 revealKey。
 */
import { revalidatePath } from 'next/cache'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/lib/db'
import { apiKeys } from '@/lib/db/schema'
import { getCurrentUser } from '@/lib/auth'
import { generateKey } from '@/lib/keys'
import { sealUserKey } from '@/lib/key-vault'
import { logger } from '@/lib/logger'
import { checkRate } from '@/lib/rate-limit'
import { liveGroups } from '@/lib/pricing/groups'
import { listKeyModels } from '@/lib/gateway/key-info'
import { apiOrigin } from '@/lib/connect/origin'


/** 一个账号最多几把 key,防止刷爆 */
const MAX_KEYS_PER_USER = 20
// 3B：公开网关开关（YUNMENG_PUBLIC_GATEWAY=on）打开后才允许创建密钥。
const realApiEnabled = (): boolean => process.env.YUNMENG_PUBLIC_GATEWAY === 'on'

export type CreateKeyState =
  | { ok: true; plaintext: string; name: string; group: string; origin: string; protocol: 'openai' | 'anthropic'; models: string[]; /** 已加密保存，以后还能复制 */ saved: boolean }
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
    const existing = await db.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.userId, user.id))
    if (existing.length >= MAX_KEYS_PER_USER) {
      return { ok: false, error: `最多 ${MAX_KEYS_PER_USER} 把密钥，请先删除不用的` }
    }

    const k = generateKey(), keyCipher = sealUserKey(k.plaintext)
    await db.insert(apiKeys).values({
      userId: user.id,
      name: parsed.data,
      productGroup: group.id,
      keyHash: k.hash,
      keyPrefix: k.display,
      keyCipher,
      status: 'active',
    })
    logger.info('创建 API key', { userId: user.id, group: group.id })
    revalidatePath('/dashboard/keys')
    let models: string[] = []
    try { models = (await listKeyModels(group.id)).map((m) => m.id) } catch { /* 列表失败不影响建 key */ }
    return { ok: true, plaintext: k.plaintext, name: parsed.data, group: group.displayName, origin: apiOrigin(), protocol: group.protocol, models, saved: keyCipher !== null }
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

  await db.delete(apiKeys).where(and(eq(apiKeys.id, id), eq(apiKeys.userId, user.id)))
  logger.info('删除 API key', { userId: user.id })
  revalidatePath('/dashboard/keys')
}

/**
 * 启用/禁用。禁用后网关立刻拒绝该 key(findActiveKeyByHash 只查 active)。
 * 启用时分组必须是当前可购买的:老站迁来的密钥分组是老站名字,要先用 chooseKeyGroup 选新分组。
 */
export async function toggleKey(formData: FormData): Promise<void> {
  const user = await getCurrentUser()
  if (!user) return
  const id = String(formData.get('id') ?? '')
  const next = formData.get('next') === 'active' ? 'active' : 'disabled'
  if (!z.uuid().safeParse(id).success) return

  if (next === 'active') {
    const [k] = await db.select({ group: apiKeys.productGroup }).from(apiKeys).where(and(eq(apiKeys.id, id), eq(apiKeys.userId, user.id)))
    if (!k || !(await liveGroups()).some((g) => g.id === k.group)) return
  }
  await db
    .update(apiKeys)
    .set({ status: next })
    .where(and(eq(apiKeys.id, id), eq(apiKeys.userId, user.id)))
  logger.info('切换 API key 状态', { userId: user.id, status: next })
  revalidatePath('/dashboard/keys')
}

/**
 * 老站迁来的密钥:老站分组和新站对不上,由用户自己选一个新分组并启用。密钥本身不变,客户端不用改配置。
 * 只对分组不是当前可购买分组的密钥生效(正常新建的密钥分组不在这里改)。
 */
export async function chooseKeyGroup(formData: FormData): Promise<void> {
  const user = await getCurrentUser()
  if (!user) return
  const id = String(formData.get('id') ?? '')
  if (!z.uuid().safeParse(id).success) return
  const groups = await liveGroups()
  const group = groups.find((g) => g.id === String(formData.get('group') ?? ''))
  if (!group) return

  const [k] = await db.select({ group: apiKeys.productGroup }).from(apiKeys).where(and(eq(apiKeys.id, id), eq(apiKeys.userId, user.id)))
  if (!k || groups.some((g) => g.id === k.group)) return
  await db
    .update(apiKeys)
    .set({ productGroup: group.id, status: 'active' })
    .where(and(eq(apiKeys.id, id), eq(apiKeys.userId, user.id)))
  logger.info('老密钥选择分组', { userId: user.id, group: group.id })
  revalidatePath('/dashboard/keys')
}
