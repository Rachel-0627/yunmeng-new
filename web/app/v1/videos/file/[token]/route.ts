/** GET /v1/videos/file/{token} —— 用签名链接下载已完成的视频（不需要密钥，24 小时有效）。 */
import { downloadVideoByLink } from '@/lib/gateway/videos'
import { publicGatewayEnabled, gatewayError } from '@/lib/gateway/gateway'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  if (!publicGatewayEnabled()) return gatewayError('chat', 503, '服务暂未开放')
  return downloadVideoByLink(req, (await ctx.params).token)
}
