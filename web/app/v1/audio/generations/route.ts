/** POST /v1/audio/generations —— 音频生成与语音合成，异步任务，按秒或按千字符计费。 */
import { createAudio } from '@/lib/gateway/audio'
import { publicGatewayEnabled, gatewayError } from '@/lib/gateway/gateway'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300
export async function POST(req: Request) {
  if (!publicGatewayEnabled()) return gatewayError('chat', 503, '服务暂未开放')
  return createAudio(req)
}
