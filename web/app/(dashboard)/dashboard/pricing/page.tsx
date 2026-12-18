import { listPublicPrices } from '@/lib/pricing/catalog-store'
import { listPublicUnitPrices } from '@/lib/pricing/unit-catalog'
import { PriceTable } from '@/components/marketing/price-table'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'
import { PageHeader, panel } from '@/components/dashboard/ui'
import { site } from '@/lib/site'

export const metadata = { title: `模型价格 — ${site.name}` }
export const dynamic = 'force-dynamic'

/** 控制台内的价格页:登录后不用跳回官网也能查价,数据与公开 /pricing 页相同 */
export default async function DashboardPricing() {
  const data = await Promise.all([listPublicPrices(), listPublicUnitPrices()]).catch(() => null)
  const desc = publicGatewayEnabled()
    ? '按百万 Token 独立计价，单位：人民币元。标「在售」的模型现在就能调用。'
    : '按百万 Token 独立计价，单位：人民币元。API 暂未开放，以下为价格预览。'
  return (
    <>
      <PageHeader title="模型价格" desc={desc} />
      <div className="mt-8">
        {data ? (
          <PriceTable rows={data[0]} units={data[1]} />
        ) : (
          <p className={`${panel} text-[15px] text-[var(--muted)]`}>暂时无法读取价格，请稍后刷新。</p>
        )}
      </div>
    </>
  )
}
