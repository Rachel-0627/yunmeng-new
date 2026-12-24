import { hasOpsAccess } from '@/lib/auth/ops'
import { listReviewQueue } from '@/lib/gateway/reconcile'
import { listAutoReleased,autoReleaseEnabled } from '@/lib/gateway/auto-release'
import { formatCny } from '@/lib/money'
import { ReviewForm } from '@/components/ops/review-form'
export const dynamic='force-dynamic'
const modeLabel=(m:string)=>m==='real'?'真实线路':'模拟'
export default async function Reviews(){
 if(!(await hasOpsAccess()))return null
 const [rows,released]=await Promise.all([listReviewQueue(),listAutoReleased()])
 const time=(d:Date|null)=>d?d.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):'—'
 return <main className="mx-auto max-w-5xl p-6 space-y-4"><h1 className="text-2xl font-semibold">异常请求对账</h1><p className="text-sm text-muted">真实线路和模拟环境转人工对账的请求都在这里。超时不代表零用量：先到上游（如泽西的使用日志）核实实际用量，再按实际用量结算，或确认零用量后释放冻结。每次裁决都会记入审计，不可重复。真实线路在途超过 30 分钟未结束的请求也会列出，可先转入待对账。显示最近 100 条。</p>
 {!rows.length&&<p>暂无待对账记录。</p>}
 {rows.map(r=><section key={r.requestId} className="rounded border border-border p-4 space-y-2"><h2 className="font-medium">{r.model} · 冻结 {formatCny(r.reserved)} · {modeLabel(r.mode)}</h2><p className="break-all text-xs text-muted">请求 {r.requestId} · 用户 {r.userId} · {r.status}{r.reason?' · '+r.reason:''} · {r.updatedAt.toISOString()}</p><ReviewForm key={r.status} id={r.requestId} status={r.status} ready={r.ready}/></section>)}
 <h2 className="pt-6 text-xl font-semibold">自动退回记录</h2>
 <p className="text-sm text-muted">{autoReleaseEnabled()?'分不清上游是否收费的请求，等待期过后会自动解冻给用户，不扣费。':'自动退回已关闭，新的待核对请求需要在上面人工处理。'}可拿时间和模型对照上游账单，上游收了费的由平台承担。最高费用是预占金额，实际费用通常低得多。显示最近 100 条，时间为北京时间。</p>
 {!released.length&&<p>暂无自动退回记录。</p>}
 {released.map(r=><section key={r.requestId} className="rounded border border-border p-4 space-y-1"><h3 className="font-medium">{r.model} · 最高费用 {formatCny(r.reserved)}</h3><p className="break-all text-xs text-muted">发出 {time(r.dispatchedAt)} · 退回 {time(r.updatedAt)} · 用户 {r.userId} · 请求 {r.requestId} · {r.reason}</p></section>)}
 </main>
}
