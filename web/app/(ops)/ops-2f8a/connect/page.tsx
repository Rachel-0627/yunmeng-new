import { hasOpsAccess } from '@/lib/auth/ops'
import { openaiGrants } from '@/lib/gateway/quick-connect'
import { liveGatewayEnabled } from '@/lib/gateway/route-types'
import { QuickConnect } from '@/components/ops/quick-connect'
export const dynamic = 'force-dynamic'
export default async function Connect() {
  if (!(await hasOpsAccess())) return null
  let grants: { origin: string; label: string }[] = [], error = ''
  try { grants = openaiGrants().map(g => ({ origin: g.origin, label: g.label })) } catch (e) { error = e instanceof Error ? e.message : '出口配置无效' }
  return <main className="mx-auto max-w-5xl p-6 space-y-5">
    <h1 className="text-2xl font-semibold">快速连接 ChatGPT</h1>
    <p className="text-sm text-muted">粘贴 OpenAI API Key，自动读取 GPT 模型、加密保存 Key、建立产品分组和真实路由，并用一次极小的真实请求验证后上线。售价取自已导入的人民币价格表，成本需要你填写并满足 5% 毛利底线。</p>
    {error ? <p className="text-red-700">{error}</p> : <QuickConnect grants={grants} liveEnabled={liveGatewayEnabled()} />}
  </main>
}
