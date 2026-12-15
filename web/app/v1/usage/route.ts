/** GET /v1/usage —— 用 API Key 查询人民币可用余额（CC Switch 用量卡片使用，字段与其约定一致）。 */
import { authenticateKey, availableMicroCny, groupName } from '@/lib/gateway/key-info'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export async function GET(req: Request) {
  try {
    const auth = await authenticateKey(req)
    if ('error' in auth) return Response.json({ isValid: false, status: auth.error === 401 ? '密钥无效或已禁用' : '请求过于频繁' }, { status: auth.error, headers: { 'Cache-Control': 'no-store' } })
    const { key, user } = auth.found
    if(key.legacyModelScope!==null)return Response.json({isValid:false,status:'旧站迁移密钥不支持余额查询'}, {status:403,headers:{'Cache-Control':'no-store'}})
    const money = await availableMicroCny(user.id)
    return Response.json({ isValid: true, planName: await groupName(key.productGroup), remaining: Math.max(0, money.available) / 1_000_000, unit: 'CNY', balance: money.balance / 1_000_000, held: money.held / 1_000_000 }, { headers: { 'Cache-Control': 'no-store' } })
  } catch { return Response.json({ isValid: true, status: '查询暂不可用' }, { status: 503 }) }
}
