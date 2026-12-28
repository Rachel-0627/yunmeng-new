/** 产品分组的保存和删除（后台「产品分组」页）。权限由调用方检查。 */
import { and, count, eq } from 'drizzle-orm'
import { db } from '../db'
import { apiKeys, modelRoutes, models, productGroupSettings } from '../db/schema'

export type GroupInput = { groupId: string; displayName: string; blurb: string; protocol: 'anthropic' | 'openai'; upstreamId: string; secretSlot: string; sortOrder: number }

/**
 * 新分组一律是待验证；已有分组只改资料，状态保持不变（上线由路由审批决定，见 gateway/live-check.ts）。
 * 在售分组不能改转发协议：协议和在线路由不一致时，网关会拒绝这个分组的全部请求。
 */
export async function saveGroupSettings(input: GroupInput): Promise<{ created: boolean; status: string }> {
  return db.transaction(async tx => {
    const [old] = await tx.select().from(productGroupSettings).where(eq(productGroupSettings.groupId, input.groupId)).for('update')
    const { groupId, ...info } = input
    if (!old) {
      const [row] = await tx.insert(productGroupSettings).values({ groupId, ...info, ratio: 1, status: 'pending' }).onConflictDoNothing().returning()
      if (!row) throw new Error('这个分组刚刚被创建，请刷新页面')
      return { created: true, status: row.status }
    }
    if (old.status === 'live' && old.protocol !== info.protocol) throw new Error('在售分组不能改转发协议，改了客户会马上调用失败。请新建一个分组，或先下线它的路由')
    await tx.update(productGroupSettings).set({ ...info, updatedAt: new Date() }).where(eq(productGroupSettings.groupId, groupId))
    return { created: false, status: old.status }
  })
}

/** 还有模型、有效密钥或路由挂在分组上时不删，否则那些密钥会一直报错。 */
export async function deleteGroupSettings(groupId: string): Promise<void> {
  await db.transaction(async tx => {
    const [old] = await tx.select({ id: productGroupSettings.groupId }).from(productGroupSettings).where(eq(productGroupSettings.groupId, groupId)).for('update')
    if (!old) throw new Error('分组不存在，请刷新页面')
    const [[m], [k], [r]] = await Promise.all([
      tx.select({ n: count() }).from(models).where(eq(models.productGroup, groupId)),
      tx.select({ n: count() }).from(apiKeys).where(and(eq(apiKeys.productGroup, groupId), eq(apiKeys.status, 'active'))),
      tx.select({ n: count() }).from(modelRoutes).where(eq(modelRoutes.productGroup, groupId)),
    ])
    if (m.n || k.n || r.n) throw new Error(`不能删：还有 ${m.n} 个模型、${k.n} 把有效密钥、${r.n} 条路由挂在这个分组上`)
    await tx.delete(productGroupSettings).where(eq(productGroupSettings.groupId, groupId))
  })
}
