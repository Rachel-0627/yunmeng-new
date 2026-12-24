/** GET /v1/codex/models —— Codex 的模型菜单（Codex 自己的目录格式），?model= 指定时只列那一个，且必须是当前密钥分组能用的。 */
import { authenticateKey, listKeyModels } from '@/lib/gateway/key-info'
import { publicGatewayEnabled, gatewayError } from '@/lib/gateway/gateway'
import { codexCatalog } from '@/lib/gateway/codex-catalog'
import { LEGACY_KEY_MESSAGE } from '@/lib/db/queries/keys'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export async function GET(req: Request) {
  if (!publicGatewayEnabled()) return gatewayError('responses', 503, '服务暂未开放')
  try {
    const auth = await authenticateKey(req)
    if ('error' in auth) return gatewayError('responses', auth.error!, auth.error === 401 ? '无效或已禁用的 API Key' : auth.error === 403 ? LEGACY_KEY_MESSAGE : '请求过于频繁')
    const rows = await listKeyModels(auth.found.key.productGroup)
    const q = new URL(req.url).searchParams
    return Response.json(codexCatalog(rows, q.get('client_version'), q.get('model')), { headers: { 'Cache-Control': 'no-store' } })
  } catch { return gatewayError('responses', 503, '服务暂不可用') }
}
