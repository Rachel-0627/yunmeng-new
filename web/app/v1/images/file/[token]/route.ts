/** GET /v1/images/file/{token} —— 下载生图结果（本站转发，不暴露上游地址）。 */
import { downloadImage } from '@/lib/gateway/image-file'
import { publicGatewayEnabled, gatewayError } from '@/lib/gateway/gateway'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  if (!publicGatewayEnabled()) return gatewayError('chat', 503, '服务暂未开放')
  return downloadImage(_req, (await ctx.params).token)
}
