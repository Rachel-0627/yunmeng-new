import Link from 'next/link'
import { formatCny } from '@/lib/money'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'
export function LowBalance({balanceMicroCny,spend7dMicroCny}:{balanceMicroCny:number;spend7dMicroCny:number}){
 if(balanceMicroCny>0&&(spend7dMicroCny<=0||balanceMicroCny/(spend7dMicroCny/7)>5))return null
 return <div role="status" className="rounded-lg border border-border bg-card p-4 text-sm">当前余额 {formatCny(balanceMicroCny)}。{publicGatewayEnabled()?<>余额不多了，<Link href="/dashboard/billing" className="underline">去充值</Link>。</>:<>API 暂未开放。 <Link href="/dashboard/billing" className="underline">查看账单</Link></>}</div>
}
