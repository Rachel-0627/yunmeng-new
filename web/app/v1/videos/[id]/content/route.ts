/** GET /v1/videos/{id}/content —— 下载已完成的视频（variant=video|thumbnail|spritesheet）。 */
import { downloadVideo } from '@/lib/gateway/videos'
import { publicGatewayEnabled, gatewayError } from '@/lib/gateway/gateway'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!publicGatewayEnabled()) return gatewayError('chat', 503, '服务暂未开放')
  return downloadVideo(req, (await ctx.params).id)
}
