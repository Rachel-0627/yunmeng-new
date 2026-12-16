/** POST /v1/videos —— 生视频（OpenAI Videos / Sora 2 格式），按秒计费的异步任务。 */
import { createVideo } from '@/lib/gateway/videos'
import { publicGatewayEnabled, gatewayError } from '@/lib/gateway/gateway'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300
export async function POST(req: Request) {
  if (!publicGatewayEnabled()) return gatewayError('chat', 503, '服务暂未开放')
  return createVideo(req)
}
