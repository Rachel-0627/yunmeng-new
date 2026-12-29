import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { hasOpsAccess } from '@/lib/auth/ops'
import { unitModels, unitCharges } from '@/lib/db/schema-unit'
import { egressGrants } from '@/lib/gateway/egress'
import { LIVE_KINDS } from '@/lib/billing/unit'
import { PageHead, page } from '@/components/ops/ui'
import { UnitModels } from '@/components/ops/unit-models'
import { reconcileVideoJobs } from '@/lib/gateway/videos'
import { reconcileAudioJobs } from '@/lib/gateway/audio'
export const metadata = { title: '按张/按秒' }
export const dynamic = 'force-dynamic'
export default async function Units() {
  if (!(await hasOpsAccess())) return null
  // 顺带补查未结算的视频、音频任务（另有 ops/poll-video-jobs.ts 定时执行）。
  try { await reconcileVideoJobs(10); await reconcileAudioJobs(10) } catch { /* 不影响页面 */ }
  const [rows, waiting] = await Promise.all([
    db.select().from(unitModels).orderBy(unitModels.kind, unitModels.modelId),
    db.$count(unitCharges, eq(unitCharges.status, 'review')),
  ])
  return <main className={page + ' space-y-6'}>
    <PageHead title="按张/按秒">图片、视频、音频模型。价格来自导入的价格表；在这里填上游和成本，每个规格毛利至少 5% 才能上线。客户调用时先按数量预扣，按实际生成的数量结算，多扣的退回，上游明确失败就全额退款。</PageHead>
    <UnitModels grants={egressGrants().filter(g => g.protocol === 'openai').map(g => g.provider + ' ' + g.origin)}
      models={rows.map(m => ({ id: m.id, modelId: m.modelId, name: m.displayName, kind: m.kind, unit: m.unit, prices: m.prices, costs: m.costs ?? null, upstream: m.upstream ?? null, status: m.status, version: m.version, note: m.note, gatewayOpen: LIVE_KINDS.has(m.kind) }))}
      waiting={waiting} />
  </main>
}
