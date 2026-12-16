/** GET /v1/videos/{id} —— 查询视频任务；完成时按实际秒数结算，失败退款。 */
import { retrieveVideo } from '@/lib/gateway/videos'
import { publicGatewayEnabled, gatewayError } from '@/lib/gateway/gateway'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!publicGatewayEnabled()) return gatewayError('chat', 503, '服务暂未开放')
  return retrieveVideo(req, (await ctx.params).id)
}
