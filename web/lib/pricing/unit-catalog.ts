/** 公开价格页：在售的按张 / 按秒计费模型（生图、视频）。只读售价，不含进货价。 */
import { eq } from 'drizzle-orm'
import { db } from '../db'
import { unitModels } from '../db/schema-unit'
import { LIVE_KINDS } from '../billing/unit'

import type { PublicUnitPrice } from './unit-label'
export type { PublicUnitPrice }

export async function listPublicUnitPrices(): Promise<PublicUnitPrice[]> {
  const rows = await db.select({ modelId: unitModels.modelId, displayName: unitModels.displayName, kind: unitModels.kind, unit: unitModels.unit, prices: unitModels.prices }).from(unitModels).where(eq(unitModels.status, 'live')).orderBy(unitModels.modelId)
  return rows.filter(r => LIVE_KINDS.has(r.kind) && r.prices && Object.keys(r.prices).length > 0)
}
