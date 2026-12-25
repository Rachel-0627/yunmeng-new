/** GET /v1/audio/tasks/{id} —— 查询音频任务；完成时按实际用量结算，失败退款。 */
import { retrieveAudio } from '@/lib/gateway/audio'
import { publicGatewayEnabled, gatewayError } from '@/lib/gateway/gateway'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!publicGatewayEnabled()) return gatewayError('chat', 503, '服务暂未开放')
  return retrieveAudio(req, (await ctx.params).id)
}
