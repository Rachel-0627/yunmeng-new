/** 3B：用 API Key 查询可用模型与余额（/v1/models、/v1/usage），供客户端和 CC Switch 使用。 */
import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from '../db'
import { models, modelRoutes, productGroupSettings, creditLedger, requestBudgets } from '../db/schema'
import { extractKey, hashKey } from '../keys'
import { findActiveKeyByHash, isUnpickedLegacyKey } from '../db/queries/keys'
import { checkRate } from '../rate-limit'
import { clientIp } from './client-ip'
import { productionMode } from './route-types'
import { heldStates } from './budget'
import { tryReleaseExpiredHolds } from './auto-release'

export async function authenticateKey(req: Request) {
  const ip = clientIp(req.headers)
  if (!(await checkRate('gw-ip:' + ip, Number(process.env.YUNMENG_IP_RPM) || 600, 60)).ok) return { error: 429 as const }
  const plaintext = extractKey(req.headers)
  const found = plaintext && plaintext.length <= 256 ? await findActiveKeyByHash(hashKey(plaintext)) : null
  if (!found) {
    if (!(await checkRate('gw-badkey:' + ip, 30, 600)).ok) return { error: 429 as const }
    if (plaintext && plaintext.length <= 256 && await isUnpickedLegacyKey(hashKey(plaintext))) return { error: 403 as const }
    return { error: 401 as const }
  }
  return { found }
}

export async function listKeyModels(productGroup: string) {
  const statuses = productionMode() ? ['live'] : ['live', 'mock_ready']
  return db.select({ id: models.modelId, name: models.displayName, created: models.createdAt })
    .from(modelRoutes).innerJoin(models, eq(models.id, modelRoutes.modelRowId))
    .where(and(eq(modelRoutes.productGroup, productGroup), inArray(modelRoutes.status, statuses))).orderBy(models.sortOrder, models.modelId)
}

/** 可用余额 = 流水合计 − 未结清预占（微元）。先退回已过等待期的待核对请求。 */
export async function availableMicroCny(userId: string) {
  await tryReleaseExpiredHolds(userId)
  const [balance] = await db.select({ total: sql<string>`coalesce(sum(${creditLedger.deltaMicroCny}),0)` }).from(creditLedger).where(eq(creditLedger.userId, userId))
  const [held] = await db.select({ total: sql<string>`coalesce(sum(${requestBudgets.reservedMicroCny}),0)` }).from(requestBudgets).where(and(eq(requestBudgets.userId, userId), inArray(requestBudgets.status, heldStates)))
  return { balance: Number(balance.total), held: Number(held.total), available: Number(balance.total) - Number(held.total) }
}

export async function groupName(groupId: string) {
  const [g] = await db.select({ name: productGroupSettings.displayName }).from(productGroupSettings).where(eq(productGroupSettings.groupId, groupId))
  return g?.name || groupId
}
