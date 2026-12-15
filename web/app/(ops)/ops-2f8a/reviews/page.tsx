import { hasOpsAccess } from '@/lib/auth/ops'
import { listReviewQueue } from '@/lib/gateway/reconcile'
import { listUnitReviewQueue } from '@/lib/billing/unit'
import { unitReviewReady } from '@/lib/billing/unit-review-policy'
import { formatCny } from '@/lib/money'
import { reviewReady } from '@/lib/gateway/review-policy'
import { ReviewForm } from '@/components/ops/review-form'
export const dynamic='force-dynamic'
export default async function Reviews(){
 if(!(await hasOpsAccess()))return null
 const [rows,units]=await Promise.all([listReviewQueue(),listUnitReviewQueue()])
 return <main className="mx-auto max-w-5xl p-6 space-y-4"><h1 className="text-2xl font-semibold">异常请求对账</h1><p className="text-sm text-muted">模拟与真实请求。模拟等待两分钟，真实等待35分钟。超时不代表零用量；人工确认依据后才能结算或释放。超预算请求仍需另行处理。显示最近 100 条。</p>
 {!rows.length&&!units.length&&<p>暂无待对账记录。</p>}
 {rows.map(r=><section key={r.requestId} className="rounded border border-border p-4 space-y-2"><h2 className="font-medium">{r.model} · {formatCny(r.reserved)}</h2><p className="break-all text-xs text-muted">请求 {r.requestId} · 用户 {r.userId} · {r.mode} · {r.status} · {r.updatedAt.toISOString()}</p><ReviewForm key={r.status} id={r.requestId} status={r.status} ready={reviewReady({...r,route:{mode:r.mode}})}/></section>)}
 <h2 className="text-xl font-semibold">图片、视频订单对账</h2><p className="text-sm">未知结果等待15分钟；已有视频任务由上游补查处理。人工退款必须核实凭证。</p>
 {units.map(r=><section key={r.requestId} className="rounded border border-border p-4 space-y-2"><h3>{r.modelId} · {r.variant} · 预扣 {formatCny(r.held)} · {r.units} 单位</h3><p className="break-all text-xs text-muted">请求 {r.requestId} · 用户 {r.userId} · {r.status}</p><ReviewForm key={r.status} id={r.requestId} status={r.status} ready={unitReviewReady(r)} kind="unit" maxUnits={r.units}/></section>)}
 </main>
}
