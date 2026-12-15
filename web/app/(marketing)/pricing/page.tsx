import { listPublicPrices } from '@/lib/pricing/catalog-store'
import { PriceTable } from '@/components/marketing/price-table'
export const metadata={title:'模型价格 · 云梦API'}
export const dynamic='force-dynamic'
export default async function Pricing(){
 try{const rows=await listPublicPrices();return <section className="mx-auto max-w-6xl px-5 py-14 space-y-6"><div className="space-y-3"><p className="text-sm font-medium text-accent">透明价格 · CNY</p><h1 className="text-3xl font-semibold">模型价格</h1><p className="text-muted">按百万 Token 独立计价，单位：人民币元。当前为开发环境，真实 API 与充值未开放。</p></div><PriceTable rows={rows}/></section>}
 catch{return <section className="mx-auto max-w-5xl p-10"><h1 className="text-2xl font-semibold">模型价格</h1><p className="mt-3 text-muted">暂时无法读取价格，请稍后刷新。不会使用历史美元费率代替。</p></section>}
}
