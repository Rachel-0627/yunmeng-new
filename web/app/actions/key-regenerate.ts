'use server'
/**
 * 重新生成 API Key：同一行换一把新密钥（名称、分组、状态、每日额度不变），旧密钥立即失效。
 * revealKey：本人再次复制或导入时取回完整密钥，每次取回都记日志（不记内容）。
 *
 * 核心逻辑在 lib/key-regenerate.ts（归属校验、防重复点击、老密钥未选分组拒绝）。
 */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { checkRate } from '@/lib/rate-limit'
import { liveGroups } from '@/lib/pricing/groups'
import { listKeyModels } from '@/lib/gateway/key-info'
import { apiOrigin } from '@/lib/connect/origin'
import { regenerateUserKey, revealUserKey } from '@/lib/key-regenerate'
import type { CreateKeyState } from './keys'

export async function regenerateKey(_prev: CreateKeyState, formData: FormData): Promise<CreateKeyState> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: '请重新登录' }
  if (process.env.YUNMENG_PUBLIC_GATEWAY !== 'on') return { ok: false, error: '真实 API 未开放，暂不能重新生成。' }
  const id = String(formData.get('id') ?? '')
  if (!z.uuid().safeParse(id).success) return { ok: false, error: '密钥不存在' }

  try {
    const gate = await checkRate(`regenkey:${user.id}`, 10, 60 * 60)
    if (!gate.ok) return { ok: false, error: '操作过于频繁，请稍后再试' }

    const groups = await liveGroups()
    const r = await regenerateUserKey(user.id, id, groups.map((g) => g.id), String(formData.get('prefix') ?? '').slice(0, 64))
    if (!r.ok) return r
    const group = groups.find((g) => g.id === r.groupId)!
    logger.info('重新生成 API key', { userId: user.id, keyId: id, group: group.id })
    revalidatePath('/dashboard/keys')

    let models: string[] = []
    try { models = (await listKeyModels(group.id)).map((m) => m.id) } catch { /* 列表失败不影响 */ }
    return { ok: true, plaintext: r.plaintext, name: r.name, group: group.displayName, origin: apiOrigin(), protocol: group.protocol, models, saved: r.saved }
  } catch (e) {
    logger.error('重新生成 key 失败', { userId: user.id, detail: e instanceof Error ? e.message : String(e) })
    return { ok: false, error: '重新生成失败，请重试' }
  }
}

export async function revealKey(id: string): Promise<NonNullable<CreateKeyState>> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: '请重新登录' }
  if (!z.uuid().safeParse(id).success) return { ok: false, error: '密钥不存在' }
  try {
    const gate = await checkRate(`revealkey:${user.id}`, 60, 60 * 60)
    if (!gate.ok) return { ok: false, error: '操作过于频繁，请稍后再试' }
    const groups = await liveGroups()
    const r = await revealUserKey(user.id, id, groups.map((g) => g.id))
    if (!r.ok) return r
    const group = groups.find((g) => g.id === r.groupId)!
    logger.info('取回 API key', { userId: user.id, keyId: id })
    let models: string[] = []
    try { models = (await listKeyModels(group.id)).map((m) => m.id) } catch { /* 列表失败不影响 */ }
    return { ok: true, plaintext: r.plaintext, name: r.name, group: group.displayName, origin: apiOrigin(), protocol: group.protocol, models, saved: true }
  } catch (e) {
    logger.error('取回 key 失败', { userId: user.id, detail: e instanceof Error ? e.message : String(e) })
    return { ok: false, error: '暂时取不到，请稍后再试' }
  }
}
