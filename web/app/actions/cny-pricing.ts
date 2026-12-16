'use server'
import { hasOpsAccess } from '@/lib/auth/ops'
import { getCurrentUser } from '@/lib/auth'
import { saveCnyDraft } from '@/lib/pricing/cny-store'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
export async function saveDraftPrice(_prev: { ok: boolean; message: string } | undefined, form: FormData) {
  if (!(await hasOpsAccess())) return { ok: false, message: '未授权' }
  const actor = await getCurrentUser()
  if (!actor) return { ok: false, message: '未授权' }
  const id = z.uuid().safeParse(form.get('id'))
  if (!id.success) return { ok: false, message: '模型 ID 无效' }
  const value = (k: string) => String(form.get(k) ?? '').trim()
  try {
    const version = await saveCnyDraft({ modelRowId: id.data, expectedVersion: Number(value('version')), prices: { input: value('input'), output: value('output'), cacheRead: value('cacheRead') || null, cacheWrite: value('cacheWrite') || null }, maxPromptTokens: value('maxPromptTokens') ? Number(value('maxPromptTokens')) : null, changedBy: actor.id })
    revalidatePath('/ops-2f8a/models')
    return { ok: true, message: '已保存草稿 v' + version }
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : '保存失败' } }
}
