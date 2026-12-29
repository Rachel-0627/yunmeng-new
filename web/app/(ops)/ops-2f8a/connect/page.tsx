import { hasOpsAccess } from '@/lib/auth/ops'
import { openaiGrants } from '@/lib/gateway/quick-connect'
import { liveGatewayEnabled } from '@/lib/gateway/route-types'
import { upstreamHealth, type Health } from '@/lib/db/queries/ops-lines'
import { QuickConnect } from '@/components/ops/quick-connect'
import { PageHead, Section, Table, fmtTime, num, page, small, td, tr } from '@/components/ops/ui'
export const metadata = { title: '上游连接' }
export const dynamic = 'force-dynamic'

const seconds = (n: number | null) => n === null ? '—' : n < 10 ? n.toFixed(1) + ' 秒' : Math.round(n) + ' 秒'
/** 有失败时不四舍五入成 100%。 */
const rate = (ok: number, all: number) => all === 0 ? '—' : (ok === all ? '100' : (Math.floor(ok / all * 1000) / 10).toFixed(1)) + '%'
function Cells({ h }: { h: Health }) {
  return <>
    {[h.day, h].map((x, i) => <td key={i} className={td + ' ' + num}>{rate(x.ok, x.requests)}{x.requests > 0 && <div className={small}>{x.ok} / {x.requests} 次</div>}</td>)}
    <td className={td + ' ' + num}>{seconds(h.p50)}</td><td className={td + ' ' + num}>{seconds(h.p95)}</td>
    <td className={td}>{h.failedAt ? <>{fmtTime(h.failedAt)}<div className={small + ' max-w-72 break-words'}>{h.failReason}</div></> : '—'}</td>
  </>
}
const HEAD = ['>近 24 小时成功率', '>近 7 天成功率', '>一半请求用时不到', '>95% 请求用时不到', '最近一次失败']

export default async function Connect() {
  if (!(await hasOpsAccess())) return null
  let grants: { origin: string; label: string }[] = [], error = ''
  try { grants = openaiGrants().map(g => ({ origin: g.origin, label: g.label })) } catch (e) { error = e instanceof Error ? e.message : '出口配置无效' }
  const ups = await upstreamHealth()
  return <main className={page}>
    <PageHead title="上游连接">看每家上游最近稳不稳，或者连接新的 ChatGPT 密钥。</PageHead>
    <Section title="上游情况" desc="按客户的真实请求统计，刷新页面更新。客户自己参数写错的请求不算。用时是从发给上游到收完整个回答，回答越长越久；视频和音频要排队，不统计用时。">
      <Table head={['上游', ...HEAD]} empty="还没有接上游。">{ups.map(u => <tr key={u.origin} className={tr}><td className={td}><span className="break-all">{u.origin.replace('https://', '')}</span><div className={small}>{u.lines} 条线路在用</div></td><Cells h={u} /></tr>)}</Table>
      {ups.some(u => u.models.length > 0) && <details className="mt-4"><summary className="cursor-pointer text-[15px] text-[var(--accent)]">按模型看</summary>
        <Table head={['模型', ...HEAD]} empty="">{ups.flatMap(u => u.models.map(m => <tr key={u.origin + m.model} className={tr}><td className={td}><span className="break-all">{m.model}</span>{ups.length > 1 && <div className={small}>{u.origin.replace('https://', '')}</div>}</td><Cells h={m} /></tr>))}</Table></details>}
    </Section>
    <Section title="快速连接 ChatGPT" desc="粘贴 OpenAI API Key，自动读取 GPT 模型、加密保存密钥、建立产品分组和路由，并用一次极小的真实请求验证后上线。售价取自已导入的价格表，成本要你填写，毛利至少 5%。">
      <div className="mt-4">{error ? <p className="text-red-700">{error}</p> : <QuickConnect grants={grants} liveEnabled={liveGatewayEnabled()} />}</div>
    </Section>
  </main>
}
