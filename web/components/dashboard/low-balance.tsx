import Link from 'next/link'
import { formatCny } from '@/lib/money'
export function LowBalance({balanceMicroCny,spend7dMicroCny}:{balanceMicroCny:number;spend7dMicroCny:number}){
 if(balanceMicroCny>0&&(spend7dMicroCny<=0||balanceMicroCny/(spend7dMicroCny/7)>5))return null
 return <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-6 py-4 text-base leading-7">
  <span>当前余额 <span className="font-semibold tabular-nums">{formatCny(balanceMicroCny)}</span>。真实调用与充值暂未开放。</span>
  <Link href="/dashboard/billing" className="font-medium text-[var(--accent)] hover:underline hover:underline-offset-4">查看账单 →</Link>
 </div>
}
