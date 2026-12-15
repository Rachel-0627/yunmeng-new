/** GET /v1/models —— 列出当前密钥分组可用的模型（OpenAI 与 Anthropic 两种格式字段都给）。 */
import { authenticateKey, listKeyModels } from '@/lib/gateway/key-info'
import { publicGatewayEnabled, gatewayError } from '@/lib/gateway/gateway'
import { liveUnitModels } from '@/lib/billing/unit'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export async function GET(req: Request) {
  if (!publicGatewayEnabled()) return gatewayError('chat', 503, '服务暂未开放')
  try {
    const auth = await authenticateKey(req)
    if ('error' in auth) return gatewayError('chat', auth.error!, auth.error === 401 ? '无效或已禁用的 API Key' : '请求过于频繁')
    const [tokenRows, unitRows] = await Promise.all([listKeyModels(auth.found.key.productGroup), liveUnitModels()])
    const scope=auth.found.key.legacyModelScope
    const rows = scope===null?[...tokenRows, ...unitRows.filter(u => !tokenRows.some(t => t.id === u.id))]:tokenRows.filter(t=>scope.includes(t.id))
    const data = rows.map(r => ({ id: r.id, object: 'model', type: 'model', display_name: r.name, owned_by: 'yunmeng', created: Math.floor(r.created.getTime() / 1000), created_at: r.created.toISOString() }))
    return Response.json({ object: 'list', data, has_more: false, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null }, { headers: { 'Cache-Control': 'no-store' } })
  } catch { return gatewayError('chat', 503, '服务暂不可用') }
}
