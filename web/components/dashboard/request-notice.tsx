import { formatCny } from '@/lib/money'
import { userRequestNotice } from '@/lib/gateway/alerts'

/** 失败请求提示：待核对的冻结、24 小时内已自动退回的。都没有时不显示。放在查过可用余额之后渲染，数字才是退回后的。 */
export async function RequestNotice({ userId }: { userId: string }) {
  const n = await userRequestNotice(userId)
  if (!n.reviewCount && !n.releasedCount) return null
  return (
    <div role="status" className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--card)] px-5 py-3.5 text-[15px] leading-7">
      {n.reviewCount > 0 && <p>有 {n.reviewCount} 次调用没有正常完成，暂时冻结 {formatCny(n.reviewMicroCny)}。一般几分钟后自动解冻，刷新页面可查看；如长时间未恢复，请联系客服。</p>}
      {n.releasedCount > 0 && <p>最近 24 小时有 {n.releasedCount} 次调用失败，没有扣费，冻结的 {formatCny(n.releasedMicroCny)} 已自动解冻。</p>}
    </div>
  )
}
