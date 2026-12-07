/**
 * 把预览里的「新增」「改价」写进数据库。一个事务:要么全写进去,要么一条都不写。
 *
 * 新模型缺的信息用保守默认值:显示名 = 模型 ID、上游 ID = 模型 ID、
 * 官方价填 0(直接定价不用它)、进货价为空(后台会提示「没录进货价」)。
 */
import { eq } from 'drizzle-orm'
import { db } from '../../db'
import { models } from '../../db/schema-models'
import type { PreviewItem } from './diff'

export type ApplyResult = { inserted: number; updated: number }

const sellCols = (i: PreviewItem) => ({
  sellInputCny: i.next.input,
  sellOutputCny: i.next.output,
  sellCacheReadCny: i.next.cacheRead,
  sellCacheWriteCny: i.next.cacheWrite,
})

export async function applyImport(items: PreviewItem[]): Promise<ApplyResult> {
  const toInsert = items.filter((i) => i.kind === 'new')
  const toUpdate = items.filter((i) => i.kind === 'update')
  const now = new Date()

  await db.transaction(async (tx) => {
    for (const i of toUpdate) {
      await tx
        .update(models)
        .set({ ...sellCols(i), updatedAt: now })
        .where(eq(models.modelId, i.modelId))
    }
    if (toInsert.length > 0) {
      await tx.insert(models).values(
        toInsert.map((i) => ({
          modelId: i.modelId,
          upstreamId: i.modelId,
          productGroup: i.group,
          displayName: i.modelId,
          status: 'active',
          // 按表格里的先后顺序排,和价格表看起来一致
          sortOrder: i.line,
          listInput: 0,
          listOutput: 0,
          listCacheRead: 0,
          listCacheWrite: 0,
          upstreamCny: {},
          ...sellCols(i),
        })),
      )
    }
  })
  return { inserted: toInsert.length, updated: toUpdate.length }
}
