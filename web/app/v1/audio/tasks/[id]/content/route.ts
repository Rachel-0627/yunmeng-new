/** GET /v1/audio/tasks/{id}/content —— 下载已完成的音频。 */
import { downloadAudio } from '@/lib/gateway/audio'
import { publicGatewayEnabled, gatewayError } from '@/lib/gateway/gateway'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!publicGatewayEnabled()) return gatewayError('chat', 503, '服务暂未开放')
  return downloadAudio(req, (await ctx.params).id)
}
