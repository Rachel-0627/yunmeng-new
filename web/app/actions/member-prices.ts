'use server'
/** 后台「会员价格」：上传核对、确认换价、手动改价、撤回、改手续费。 */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { hasOpsAccess } from '@/lib/auth/ops'
import { db } from '@/lib/db'
import { memberSettings } from '@/lib/db/schema'
import { logger } from '@/lib/logger'
import { commitMemberPrices, editMemberPrices, previewMemberPrices, revertMemberPrices, type PriceEdit } from '@/lib/pricing/member-import'
import type { MemberPriceRow } from '@/lib/pricing/member-types'

export type MemberPriceState = { ok: boolean; message: string; batchId?: string; rows?: MemberPriceRow[]; missing?: string[] } | undefined
const fail = (e: unknown): MemberPriceState => {
  const m = e instanceof Error ? e.message : ''
  if (/[\u4e00-\u9fa5]/.test(m) && !/^Failed query/.test(m)) return { ok: false, message: m.slice(0, 200) }
  logger.error('会员价格操作失败', { detail: m.slice(0, 200) })
  return { ok: false, message: '操作失败，价格没有改动' }
}
async function admin() {
  const [user, ok] = await Promise.all([getCurrentUser(), hasOpsAccess()])
  if (!user || !ok) throw new Error('未授权')
  return user
}
export async function uploadMemberPrices(_p: MemberPriceState, form: FormData): Promise<MemberPriceState> {
  try {
    const user = await admin(), file = form.get('file')
    if (!(file instanceof File) || !file.name.toLowerCase().endsWith('.xlsx') || !file.size || file.size > 1024 * 1024) return { ok: false, message: '请选择不超过 1MB 的 .xlsx 文件' }
    const { id, rows, missing } = await previewMemberPrices(new Uint8Array(await file.arrayBuffer()), file.name, user.id)
    const bad = rows.filter(r => r.errors.length).length
    return { ok: !bad, message: bad ? '有 ' + bad + ' 行不能导入，请改好表格后重新上传。现在什么都没有改。' : '核对完成，现在还没有改价。', batchId: id, rows, missing }
  } catch (e) { return fail(e) }
}
async function onBatch(form: FormData, run: (id: string, actorId: string) => Promise<number>, done: (n: number) => string, log: string): Promise<MemberPriceState> {
  try {
    const user = await admin(), id = z.uuid().safeParse(form.get('batchId'))
    if (!id.success) return { ok: false, message: '参数无效' }
    const n = await run(id.data, user.id)
    logger.info(log, { batchId: id.data, rows: n, by: user.id })
    revalidatePath('/', 'layout')
    return { ok: true, message: done(n) }
  } catch (e) { return fail(e) }
}
export const confirmMemberPrices = async (_p: MemberPriceState, form: FormData) => onBatch(form, commitMemberPrices, n => '已换成新价格，共 ' + n + ' 个规格。', '导入会员价格')
export const undoMemberPrices = async (_p: MemberPriceState, form: FormData) => onBatch(form, revertMemberPrices, n => '已恢复到这次改动之前的价格，共 ' + n + ' 个规格。', '撤回会员价格')
const rate = z.string().max(24), seenRate = z.string().max(24).nullable()
const editInput = z.object({ modelId: z.string().min(1).max(200), edits: z.array(z.object({ variant: z.string().min(1).max(100), seen: z.object({ standard: rate, agent: seenRate, channel: seenRate }), standard: rate, agent: rate, channel: rate })).min(1).max(100) })
export async function saveModelPrices(modelId: string, edits: PriceEdit[]): Promise<{ ok: boolean; message: string }> {
  try {
    const user = await admin(), input = editInput.safeParse({ modelId, edits })
    if (!input.success) return { ok: false, message: '参数无效' }
    const n = await editMemberPrices(input.data.modelId, input.data.edits, user.id)
    logger.info('手动修改会员价格', { modelId, rows: n, by: user.id })
    revalidatePath('/', 'layout')
    return { ok: true, message: '已保存 ' + n + ' 个规格，网站已按新价格收费' }
  } catch (e) { return fail(e)! }
}
export async function saveFee(_p: MemberPriceState, form: FormData): Promise<MemberPriceState> {
  try {
    const user = await admin(), raw = String(form.get('fee') ?? '').trim()
    if (!/^\d{1,2}(\.\d{1,2})?$/.test(raw) || Number(raw) > 30) return { ok: false, message: '手续费填 0–30 之间的数字，最多两位小数' }
    const values = { feeBps: Math.round(Number(raw) * 100), actorId: user.id, updatedAt: new Date() }
    await db.insert(memberSettings).values({ id: 1, ...values }).onConflictDoUpdate({ target: memberSettings.id, set: values })
    logger.info('修改佣金手续费', { feeBps: values.feeBps, by: user.id })
    revalidatePath('/ops-2f8a/tiers')
    return { ok: true, message: '已保存，之后产生的佣金按 ' + raw + '% 扣手续费' }
  } catch (e) { return fail(e) }
}
