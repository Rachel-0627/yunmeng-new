'use server'
/** 后台补退。 */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { hasOpsAccess } from '@/lib/auth/ops'
import { logger } from '@/lib/logger'
import { cnyToMicro, formatCny } from '@/lib/money'
import { createRefund, previewRefund, type RefundPreview } from '@/lib/billing/refund'

const text = (form: FormData, k: string) => String(form.get(k) ?? '')
/** 业务错误都是中文提示，可以直接给管理员看；数据库等内部错误只记日志。 */
function fail(e: unknown): string {
  const m = e instanceof Error ? e.message : ''
  if (/^[\u4e00-\u9fa5]/.test(m)) return m.slice(0, 100)
  logger.error('补退操作失败', { detail: m.slice(0, 200) })
  return '操作失败，请稍后再试'
}
export type RefundState = { ok: boolean; message?: string; preview?: RefundPreview; reason?: string; done?: boolean } | undefined
/** 补退分两步：先看结果（不改数据），再确认。 */
export async function refundCharge(_p: RefundState, form: FormData): Promise<RefundState> {
  const [user, ok] = await Promise.all([getCurrentUser(), hasOpsAccess()])
  if (!user || !ok) return { ok: false, message: '未授权' }
  const id = z.uuid().safeParse(form.get('requestId')), amount = text(form, 'amount').trim(), reason = text(form, 'reason').trim(), step = text(form, 'step')
  if (step === 'cancel') return undefined
  if (!id.success) return { ok: false, message: '参数无效' }
  if (!/^\d{1,7}(\.\d{1,6})?$/.test(amount)) return { ok: false, message: '请填写要退的金额' }
  if (!reason) return { ok: false, message: '请写明为什么退' }
  try {
    if (step !== 'confirm') return { ok: true, preview: await previewRefund(id.data, cnyToMicro(amount)), reason }
    const r = await createRefund({ requestId: id.data, amountMicroCny: cnyToMicro(amount), expectedRefunded: Number(text(form, 'refunded')), reason, actorId: user.id })
    logger.info('补退', { refundId: r.id, requestId: id.data, amount: r.amountMicroCny, by: user.id })
    revalidatePath('/ops-2f8a', 'layout')
    return { ok: true, done: true, message: '已退 ' + formatCny(r.amountMicroCny) + ' 到客户余额' }
  } catch (e) { return { ok: false, message: fail(e) } }
}
