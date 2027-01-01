'use server'
/** 后台「模型售价」：上传核对、确认换价、手动改价、撤回。 */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { hasOpsAccess } from '@/lib/auth/ops'
import { logger } from '@/lib/logger'
import { commitPrices, editPrices, previewPrices, revertPrices, type PriceEdit } from '@/lib/pricing/price-import'
import type { PriceRow } from '@/lib/pricing/price-types'

export type PriceState = { ok: boolean; message: string; batchId?: string; rows?: PriceRow[]; missing?: string[] } | undefined
const fail = (e: unknown): PriceState => {
  const m = e instanceof Error ? e.message : ''
  if (/[\u4e00-\u9fa5]/.test(m) && !/^Failed query/.test(m)) return { ok: false, message: m.slice(0, 200) }
  logger.error('改价操作失败', { detail: m.slice(0, 200) })
  return { ok: false, message: '操作失败，价格没有改动' }
}
async function admin() {
  const [user, ok] = await Promise.all([getCurrentUser(), hasOpsAccess()])
  if (!user || !ok) throw new Error('未授权')
  return user
}
export async function uploadPrices(_p: PriceState, form: FormData): Promise<PriceState> {
  try {
    const user = await admin(), file = form.get('file')
    if (!(file instanceof File) || !file.name.toLowerCase().endsWith('.xlsx') || !file.size || file.size > 1024 * 1024) return { ok: false, message: '请选择不超过 1MB 的 .xlsx 文件' }
    const { id, rows, missing } = await previewPrices(new Uint8Array(await file.arrayBuffer()), file.name, user.id)
    const bad = rows.filter(r => r.errors.length).length
    return { ok: !bad, message: bad ? '有 ' + bad + ' 行不能导入，请改好表格后重新上传。现在什么都没有改。' : '核对完成，现在还没有改价。', batchId: id, rows, missing }
  } catch (e) { return fail(e) }
}
async function onBatch(form: FormData, run: (id: string, actorId: string) => Promise<number>, done: (n: number) => string, log: string): Promise<PriceState> {
  try {
    const user = await admin(), id = z.uuid().safeParse(form.get('batchId'))
    if (!id.success) return { ok: false, message: '参数无效' }
    const n = await run(id.data, user.id)
    logger.info(log, { batchId: id.data, rows: n, by: user.id })
    revalidatePath('/', 'layout')
    return { ok: true, message: done(n) }
  } catch (e) { return fail(e) }
}
export const confirmPrices = async (_p: PriceState, form: FormData) => onBatch(form, commitPrices, n => '已换成新价格，共 ' + n + ' 个规格。', '导入售价')
export const undoPrices = async (_p: PriceState, form: FormData) => onBatch(form, revertPrices, n => '已恢复到这次改动之前的价格，共 ' + n + ' 个规格。', '撤回改价')
const rate = z.string().max(24)
const editInput = z.array(z.object({ modelId: z.string().min(1).max(200), variant: z.string().min(1).max(100), seen: rate.nullable(), price: rate })).min(1).max(1000)
export async function savePrices(edits: PriceEdit[]): Promise<{ ok: boolean; message: string }> {
  try {
    const user = await admin(), input = editInput.safeParse(edits)
    if (!input.success) return { ok: false, message: '参数无效' }
    const n = await editPrices(input.data, user.id)
    logger.info('手动修改售价', { models: new Set(input.data.map(e => e.modelId)).size, rows: n, by: user.id })
    revalidatePath('/', 'layout')
    return { ok: true, message: '已保存 ' + n + ' 个规格' }
  } catch (e) { return fail(e)! }
}
