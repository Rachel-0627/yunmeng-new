import { listPublicPrices } from '@/lib/pricing/catalog-store'
import { listPublicUnitPrices } from '@/lib/pricing/unit-catalog'
import { PriceTable } from '@/components/marketing/price-table'
import { UnitPriceTable } from '@/components/marketing/unit-price-table'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'
import { logger } from '@/lib/logger'
export const metadata={title:'模型价格 · 云梦API'}
export const dynamic='force-dynamic'
async function load(){
 try{const [rows,units]=await Promise.all([listPublicPrices(),listPublicUnitPrices()]);return {rows,units}}
 catch(e){logger.error('读取公开价格失败',{detail:e instanceof Error?e.message.slice(0,160):'unknown'});return null}
}
export default async function Pricing(){
 const data=await load()
 if(!data)return <section className="mx-auto max-w-5xl p-10"><h1 className="text-2xl font-semibold">模型价格</h1><p className="mt-3 text-muted">暂时无法读取价格，请稍后刷新。</p></section>
 const note=publicGatewayEnabled()?'按百万 Token 独立计价，单位：人民币元。标「在售」的模型现在就能调用。':'按百万 Token 独立计价，单位：人民币元。API 暂未开放，以下为价格预览。'
 return <section className="mx-auto max-w-6xl px-5 py-14 space-y-10"><div className="space-y-6"><div className="space-y-3"><p className="text-sm font-medium text-accent">透明价格 · CNY</p><h1 className="text-3xl font-semibold">模型价格</h1><p className="text-muted">{note}</p></div><PriceTable rows={data.rows}/></div><UnitPriceTable rows={data.units}/></section>
}
