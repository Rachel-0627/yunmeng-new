import { desc, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { hasOpsAccess } from '@/lib/auth/ops'
import { unitModels, unitCharges } from '@/lib/db/schema-unit'
import { egressGrants } from '@/lib/gateway/egress'
import { LIVE_KINDS } from '@/lib/billing/unit'
import { UnitModels } from '@/components/ops/unit-models'
import { reconcileVideoJobs } from '@/lib/gateway/videos'
import { reconcileAudioJobs } from '@/lib/gateway/audio'
export const dynamic = 'force-dynamic'
const fmt = (d: Date) => d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
export default async function Units() {
  if (!(await hasOpsAccess())) return null
  // 顺带补查未结算的视频、音频任务（另有 ops/poll-video-jobs.ts 定时执行）。
  try { await reconcileVideoJobs(10); await reconcileAudioJobs(10) } catch { /* 不影响页面 */ }
  const [rows, reviews] = await Promise.all([
    db.select().from(unitModels).orderBy(unitModels.kind, unitModels.modelId),
    db.select().from(unitCharges).where(eq(unitCharges.status, 'review')).orderBy(desc(unitCharges.createdAt)).limit(200),
  ])
  return <main className="mx-auto max-w-5xl p-6 space-y-5">
    <h1 className="text-2xl font-semibold">按张 / 按秒计价</h1>
    <p className="text-sm text-muted">生图、视频、音频等非 Token 模型。价格来自价目表导入（改价自动回到草稿）；这里配置上游、填写成本（每个规格毛利至少 5%）后即可上线。用户调用时先按数量预扣，按实际生成数量结算，少出退差，上游明确失败全额退款。生图接口 /v1/images/generations；生视频接口 /v1/videos（OpenAI Videos / Sora 2 格式，异步任务，完成后按实际秒数结算）；音频接口 /v1/audio/generations（异步任务，按秒或按千字符，提交时按上限预扣）。</p>
    <UnitModels grants={egressGrants().filter(g => g.protocol === 'openai').map(g => g.provider + ' ' + g.origin)}
      models={rows.map(m => ({ id: m.id, modelId: m.modelId, name: m.displayName, kind: m.kind, unit: m.unit, prices: m.prices, costs: m.costs ?? null, upstream: m.upstream ?? null, status: m.status, version: m.version, note: m.note, gatewayOpen: LIVE_KINDS.has(m.kind) }))}
      reviews={reviews.map(r => ({ requestId: r.requestId, modelId: r.modelId, units: r.units, held: (r.heldMicroCny / 1_000_000).toFixed(2), reason: r.reason ?? '', createdAt: fmt(r.createdAt) }))} />
  </main>
}
