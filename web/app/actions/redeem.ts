'use server'
/** 3C 卡密：用户兑换、管理员生成/作废。明文卡密只在生成结果里返回一次。 */
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { hasOpsAccess } from '@/lib/auth/ops'
import { checkRate } from '@/lib/rate-limit'
import { clientIp } from '@/lib/gateway/client-ip'
import { redeemCode, createBatch, voidBatch } from '@/lib/billing/redeem'
import { formatCny } from '@/lib/money'
import { logger } from '@/lib/logger'
export type RedeemState = { ok: boolean; message: string } | undefined
export async function redeem(_prev: RedeemState, form: FormData): Promise<RedeemState> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, message: '请重新登录' }
  const ip = clientIp(await headers())
  try {
    // 防爆破：每用户 10 次/10 分钟，每 IP 30 次/10 分钟（含成功）。
    if (!(await checkRate('redeem-user:' + user.id, 10, 600)).ok || !(await checkRate('redeem-ip:' + ip, 30, 600)).ok) return { ok: false, message: '尝试过于频繁，请 10 分钟后再试' }
  } catch { return { ok: false, message: '服务暂不可用，请稍后再试' } }
  try {
    const r = await redeemCode(user.id, String(form.get('code') ?? ''))
    logger.info('卡密兑换成功', { userId: user.id, amount: r.amountMicroCny })
    revalidatePath('/dashboard/billing'); revalidatePath('/dashboard')
    return { ok: true, message: '兑换成功，已到账 ' + formatCny(r.amountMicroCny) }
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message.slice(0, 80) : '兑换失败' } }
}
export type BatchState = { ok: boolean; message: string; codes?: string[]; amount?: string } | undefined
export async function generateBatch(_prev: BatchState, form: FormData): Promise<BatchState> {
  const [user, ok] = await Promise.all([getCurrentUser(), hasOpsAccess()])
  if (!user || !ok) return { ok: false, message: '未授权' }
  const parsed = z.object({ amount: z.string().trim(), count: z.coerce.number().int().min(1).max(1000), note: z.string().max(100), days: z.coerce.number().int().min(0).max(3650) }).safeParse({ amount: form.get('amount'), count: form.get('count'), note: form.get('note') ?? '', days: form.get('days') || 0 })
  if (!parsed.success) return { ok: false, message: '参数无效：面额、数量 1–1000、有效天数 0–3650' }
  try {
    const d = parsed.data
    const r = await createBatch({ amountYuan: d.amount, count: d.count, note: d.note, expiresAt: d.days ? new Date(Date.now() + d.days * 86400_000) : null, actorId: user.id })
    logger.info('生成卡密批次', { batchId: r.batch.id, count: d.count, by: user.id })
    revalidatePath('/ops-2f8a/cards')
    return { ok: true, message: `已生成 ${d.count} 张 ¥${d.amount} 卡密。明文只显示这一次，请立即下载保存。`, codes: r.codes, amount: d.amount }
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message.slice(0, 120) : '生成失败' } }
}
export async function voidCards(_prev: RedeemState, form: FormData): Promise<RedeemState> {
  const [user, ok] = await Promise.all([getCurrentUser(), hasOpsAccess()])
  if (!user || !ok) return { ok: false, message: '未授权' }
  const id = z.uuid().safeParse(form.get('batchId'))
  if (!id.success) return { ok: false, message: '参数无效' }
  try { const n = await voidBatch(id.data, user.id); revalidatePath('/ops-2f8a/cards'); return { ok: true, message: '已作废 ' + n + ' 张未使用卡密' } }
  catch (e) { return { ok: false, message: e instanceof Error ? e.message : '作废失败' } }
}
