import { listPublicPrices } from '@/lib/pricing/catalog-store'
import { listPublicUnitPrices } from '@/lib/pricing/unit-catalog'
import { PriceTable } from '@/components/marketing/price-table'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'
import { PageHeader, panel } from '@/components/dashboard/ui'
import { getCurrentUser } from '@/lib/auth'
import { effectiveTier, MEMBER_LABEL } from '@/lib/pricing/tiers'
import { pricesForTier } from '@/lib/pricing/tier-view'
import { site } from '@/lib/site'

export const metadata = { title: `模型价格 — ${site.name}` }
export const dynamic = 'force-dynamic'

/** 控制台内的价格页:登录后不用跳回官网也能查价,高级会员和企业合作看到的是自己的价格 */
export default async function DashboardPricing() {
  const user = await getCurrentUser()
  if (!user) return null
  const tier = effectiveTier(user)
  const data = await Promise.all([listPublicPrices(), listPublicUnitPrices()]).then(([rows, units]) => pricesForTier(rows, units, tier)).catch(() => null)
  const desc = publicGatewayEnabled()
    ? '单位：人民币元。文本模型按百万 Token 计价，图像、视频和音频按生成数量计价。'
    : '单位：人民币元。API 暂未开放，以下为价格预览。'
  return (
    <>
      <PageHeader title="模型价格" desc={desc} />
      {tier !== 'standard' && <p className={`mt-6 ${panel} text-[15px]`}>下面是你的<strong>{MEMBER_LABEL[tier]}价</strong>，调用时直接按这个价格扣费。</p>}
      <div className="mt-3">
        {data ? (
          <PriceTable rows={data[0]} units={data[1]} place="console" />
        ) : (
          <p className={`${panel} text-[15px] text-[var(--muted)]`}>暂时无法读取价格，请稍后刷新。</p>
        )}
      </div>
    </>
  )
}
