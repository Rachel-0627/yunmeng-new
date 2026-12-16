/** POST /v1/images/generations —— 按张计费的生图（OpenAI 格式）。 */
import { handleImages } from '@/lib/gateway/images'
import { publicGatewayEnabled, gatewayError } from '@/lib/gateway/gateway'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300
export async function POST(req: Request) {
  if (!publicGatewayEnabled()) return gatewayError('chat', 503, '服务暂未开放')
  return handleImages(req)
}
