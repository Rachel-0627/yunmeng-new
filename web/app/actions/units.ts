'use server'
/** 3D 按张/按秒计价模型：配置上游与成本、上线/下架、处理待核对扣款。仅管理员。 */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { hasOpsAccess } from '@/lib/auth/ops'
import { configureUnitModel, setUnitStatus, settleUnits, refundUnits } from '@/lib/billing/unit'
import { egressGrants } from '@/lib/gateway/egress'
import { logger } from '@/lib/logger'
export type UnitState = { ok: boolean; message: string } | undefined
async function admin() { const [u, ok] = await Promise.all([getCurrentUser(), hasOpsAccess()]); return u && ok ? u : null }
const done = (message: string): UnitState => { revalidatePath('/ops-2f8a', 'layout'); return { ok: true, message } }
const fail = (e: unknown): UnitState => ({ ok: false, message: e instanceof Error ? e.message.slice(0, 160) : '操作失败' })

export async function configureUnit(_p: UnitState, form: FormData): Promise<UnitState> {
  const user = await admin(); if (!user) return { ok: false, message: '未授权' }
  const parsed = z.object({ id: z.uuid(), version: z.coerce.number().int(), grant: z.string().min(1), upstreamModel: z.string().trim().min(1).max(128), credentialRef: z.string().trim().min(1).max(128) }).safeParse(Object.fromEntries(form))
  if (!parsed.success) return { ok: false, message: '参数无效' }
  const grant = egressGrants().find(g => g.provider + ' ' + g.origin === parsed.data.grant)
  if (!grant) return { ok: false, message: '上游地址未获出口授权' }
  const costs: Record<string, string> = {}
  for (const [k, v] of form.entries()) if (k.startsWith('cost:') && String(v).trim()) costs[k.slice(5)] = String(v).trim()
  try {
    await configureUnitModel({ id: parsed.data.id, version: parsed.data.version, costs, upstream: { provider: grant.provider, origin: grant.origin, upstreamModel: parsed.data.upstreamModel, credentialRef: parsed.data.credentialRef, authStyle: grant.authStyle }, actorId: user.id })
    logger.info('配置按次模型', { id: parsed.data.id, by: user.id })
    return done('已保存')
  } catch (e) { return fail(e) }
}
export async function toggleUnit(_p: UnitState, form: FormData): Promise<UnitState> {
  const user = await admin(); if (!user) return { ok: false, message: '未授权' }
  const parsed = z.object({ id: z.uuid(), version: z.coerce.number().int(), live: z.enum(['1', '0']) }).safeParse(Object.fromEntries(form))
  if (!parsed.success) return { ok: false, message: '参数无效' }
  try {
    await setUnitStatus({ id: parsed.data.id, version: parsed.data.version, live: parsed.data.live === '1', actorId: user.id })
    logger.info('按次模型状态变更', { id: parsed.data.id, live: parsed.data.live, by: user.id })
    return done(parsed.data.live === '1' ? '已上线' : '已下架')
  } catch (e) { return fail(e) }
}
export async function resolveUnitReview(_p: UnitState, form: FormData): Promise<UnitState> {
  const user = await admin(); if (!user) return { ok: false, message: '未授权' }
  const parsed = z.object({ requestId: z.uuid(), units: z.coerce.number().int().min(0).max(10000) }).safeParse(Object.fromEntries(form))
  if (!parsed.success) return { ok: false, message: '参数无效' }
  try {
    const r = parsed.data.units === 0 ? await refundUnits(parsed.data.requestId, '人工核对：退款') : await settleUnits(parsed.data.requestId, parsed.data.units)
    logger.info('按次扣款核对', { requestId: parsed.data.requestId, units: parsed.data.units, by: user.id })
    return done(r === 'refunded' ? '已全额退款' : '已按 ' + parsed.data.units + ' 个单位结算')
  } catch (e) { return fail(e) }
}
