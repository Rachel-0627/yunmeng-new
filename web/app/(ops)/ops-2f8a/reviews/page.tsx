import { hasOpsAccess } from '@/lib/auth/ops'
import { listReviewQueue } from '@/lib/gateway/reconcile'
import { autoReleaseSummary } from '@/lib/gateway/auto-release'
import { formatCny } from '@/lib/money'
import { ReviewForm } from '@/components/ops/review-form'
export const dynamic='force-dynamic'
const modeLabel=(m:string)=>m==='real'?'真实线路':'模拟'
export default async function Reviews(){
 if(!(await hasOpsAccess()))return null
 const [rows,auto]=await Promise.all([listReviewQueue(),autoReleaseSummary()])
 const time=(d:Date|null)=>d?d.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—'
 const full=auto.siteToday>=auto.limits.site*0.8
 return <main className="mx-auto max-w-5xl p-6 space-y-4"><h1 className="text-2xl font-semibold">异常请求对账</h1><p className="text-sm text-muted">真实线路和模拟环境转人工对账的请求都在这里。超时不代表零用量：先到上游（如泽西的使用日志）核实实际用量，再按实际用量结算，或确认零用量后释放冻结。每次裁决都会记入审计，不可重复。真实线路在途超过 30 分钟未结束的请求也会列出，可先转入待对账。显示最近 100 条，时间为北京时间。</p>
 <p className={'rounded border p-3 text-sm '+(auto.overQuota||full?'border-red-500/40 bg-red-500/[0.04] text-red-500':'border-border')}>{auto.enabled?`今天自动退回的失败请求，估算成本 ${formatCny(auto.siteToday)}，全站每天上限 ${formatCny(auto.limits.site)}，每个账号每天上限 ${formatCny(auto.limits.user)}。`:'自动退回已关闭，失败的请求都要在这里人工处理。'}{auto.overQuota?`有 ${auto.overQuota} 笔因为超过额度被冻结，需要你处理。`:''}</p>
 {!rows.length&&<p>暂无待对账记录。</p>}
 {rows.map(r=><section key={r.requestId} className="rounded border border-border p-4 space-y-2"><h2 className="font-medium">{r.model} · 冻结 {formatCny(r.reserved)} · {modeLabel(r.mode)}</h2><p className="break-all text-xs text-muted">请求 {r.requestId} · 用户 {r.userId} · {r.status}{r.reason?' · '+r.reason:''} · {time(r.updatedAt)}</p><ReviewForm key={r.status} id={r.requestId} status={r.status} ready={r.ready}/></section>)}
 <h2 className="pt-6 text-xl font-semibold">自动退回记录</h2>
 <p className="text-sm text-muted">上游失败、分不清有没有收费的请求，已经当场退回，没有扣客户的钱。可以按时间和模型对照上游账单；上游收了费的由平台承担。显示最近 100 条。</p>
 {!auto.rows.length&&<p>暂无自动退回记录。</p>}
 {auto.rows.map(r=><section key={r.requestId} className="rounded border border-border p-4 space-y-1"><h3 className="font-medium">{r.model} · 估算成本 {formatCny(r.estimated)}</h3><p className="break-all text-xs text-muted">发出 {time(r.dispatchedAt)} · 退回 {time(r.updatedAt)} · 用户 {r.userId} · 请求 {r.requestId} · {r.detail}</p></section>)}
 </main>
}
