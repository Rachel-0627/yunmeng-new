import { hasOpsAccess } from '@/lib/auth/ops'
import { listReviewQueue } from '@/lib/gateway/reconcile'
import { formatCny } from '@/lib/money'
import { reviewReady } from '@/lib/gateway/review-policy'
import { ReviewForm } from '@/components/ops/review-form'
export const dynamic='force-dynamic'
export default async function Reviews(){
 if(!(await hasOpsAccess()))return null
 const rows=await listReviewQueue()
 return <main className="mx-auto max-w-5xl p-6 space-y-4"><h1 className="text-2xl font-semibold">异常请求对账</h1><p className="text-sm text-muted">模拟与真实请求。模拟等待两分钟，真实等待35分钟。超时不代表零用量；人工确认依据后才能结算或释放。超预算请求仍需另行处理。显示最近 100 条。</p>
 {!rows.length&&<p>暂无待对账记录。</p>}
 {rows.map(r=><section key={r.requestId} className="rounded border border-border p-4 space-y-2"><h2 className="font-medium">{r.model} · {formatCny(r.reserved)}</h2><p className="break-all text-xs text-muted">请求 {r.requestId} · 用户 {r.userId} · {r.mode} · {r.status} · {r.updatedAt.toISOString()}</p><ReviewForm key={r.status} id={r.requestId} status={r.status} ready={reviewReady({...r,route:{mode:r.mode}})}/></section>)}
 </main>
}
