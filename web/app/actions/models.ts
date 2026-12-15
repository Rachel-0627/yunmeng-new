'use server'
import { isValidGroupId } from '@/lib/pricing/groups'
/**
 * 模型目录管理(运营后台专用)。
 *
 * ⚠️ 两条硬规则,任何改动都绕不过:
 *   1. **启用前必须过赔本护栏** —— 降级到最贵兜底档时毛利低于阈值就拒绝。
 *      拦下 gpt-5.6-luna 的就是这条。
 *   2. **有用量记录的模型不能硬删** —— 只能下架。否则历史账单查不到模型名。
 */
import { revalidatePath } from 'next/cache'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/lib/db'
import { models } from '@/lib/db/schema-models'
import { usageDaily } from '@/lib/db/schema'
import { hasOpsAccess } from '@/lib/auth/ops'
import { invalidateModelCache } from '@/lib/pricing/registry'
import { logger } from '@/lib/logger'

export type ModelActionState = { ok: boolean; message: string } | undefined

async function guard(): Promise<boolean> {
  return hasOpsAccess()
}

const IdSchema = z.uuid()

/** 启用 / 下架 */
export async function setModelStatus(formData: FormData): Promise<ModelActionState> {
  if (!(await guard())) return { ok: false, message: '未授权' }
  const id = String(formData.get('id') ?? '')
  const next = formData.get('next') === 'active' ? 'active' : 'disabled'
  if (!IdSchema.safeParse(id).success) return { ok: false, message: '参数无效' }

  const [row] = await db.select().from(models).where(eq(models.id, id)).limit(1)
  if (!row) return { ok: false, message: '模型不存在' }

  if (next === 'active') return { ok: false, message: '1D 渠道与人民币成本验收前禁止上架' }
  await db.update(models).set({ status: next, updatedAt: new Date() }).where(eq(models.id, id))
  invalidateModelCache()
  revalidatePath('/ops-2f8a/models')
  logger.info('模型状态变更', { modelId: row.modelId, status: next })
  return { ok: true, message: `${row.modelId} 已${next === 'active' ? '上架' : '下架'}` }
}

/** 删除。有用量记录的只能下架,不能删。 */
export async function deleteModel(formData: FormData): Promise<ModelActionState> {
  if (!(await guard())) return { ok: false, message: '未授权' }
  const id = String(formData.get('id') ?? '')
  if (!IdSchema.safeParse(id).success) return { ok: false, message: '参数无效' }

  const [row] = await db.select().from(models).where(eq(models.id, id)).limit(1)
  if (!row) return { ok: false, message: '模型不存在' }

  const [used] = await db
    .select({ n: sql<string>`count(*)` })
    .from(usageDaily)
    .where(eq(usageDaily.model, row.modelId))
  if (row.priceVersion > 0 || Number(used?.n ?? 0) > 0) {
    return {
      ok: false,
      message: `${row.modelId} 有历史用量记录,不能删除(删了账单查不到模型名)。请改为下架。`,
    }
  }
  await db.delete(models).where(eq(models.id, id))
  invalidateModelCache()
  revalidatePath('/ops-2f8a/models')
  logger.info('模型已删除', { modelId: row.modelId })
  return { ok: true, message: `${row.modelId} 已删除` }
}

/** 改元数据(不含价格 —— 价格只能从上游同步,防手滑) */
const MetaSchema = z.object({
  displayName: z.string().trim().min(1).max(60),
  blurb: z.string().trim().max(200),
  // 同上:分组存在性查库校验,不写死枚举
  productGroup: z.string().min(1).max(32),
  contextWindow: z.coerce.number().int().positive().max(10_000_000),
  sortOrder: z.coerce.number().int().min(0).max(9999),
  recommended: z.coerce.boolean(),
  legacy: z.coerce.boolean(),
})

export async function updateModelMeta(formData: FormData): Promise<ModelActionState> {
  if (!(await guard())) return { ok: false, message: '未授权' }
  const id = String(formData.get('id') ?? '')
  if (!IdSchema.safeParse(id).success) return { ok: false, message: '参数无效' }

  const parsed = MetaSchema.safeParse({
    displayName: formData.get('displayName'),
    blurb: formData.get('blurb') ?? '',
    productGroup: formData.get('productGroup'),
    contextWindow: formData.get('contextWindow'),
    sortOrder: formData.get('sortOrder'),
    recommended: formData.get('recommended') === 'on',
    legacy: formData.get('legacy') === 'on',
  })
  if (!parsed.success) return { ok: false, message: '填写有误:' + z.prettifyError(parsed.error).slice(0, 120) }

  // 分组必须真实存在 —— z.enum 换成 z.string 后这一步不能省
  if (!(await isValidGroupId(parsed.data.productGroup))) {
    return { ok: false, message: `分组「${parsed.data.productGroup}」不存在` }
  }

  await db.update(models).set({ ...parsed.data, updatedAt: new Date() }).where(eq(models.id, id))
  invalidateModelCache()
  revalidatePath('/ops-2f8a/models')
  return { ok: true, message: '已保存' }
}

/** 从上游同步价格(只更新已有模型的价格,不新增) */
export async function syncPricesFromUpstream(): Promise<ModelActionState> {
  if (!(await guard())) return { ok: false, message: '未授权' }
  return { ok: false, message: '1D 前暂停旧上游价格同步' }
}

/**
 * 单模型调价:设置或清除倍率覆盖。
 * 空值 = 跟分组倍率走。同样过赔本护栏。
 */
export async function setModelRatio(_formData: FormData): Promise<ModelActionState> {
  if (!(await guard())) return { ok: false, message: '未授权' }
  return { ok: false, message: '旧美元倍率不再用于国内定价' }
}
