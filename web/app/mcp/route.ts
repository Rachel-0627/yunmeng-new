/** POST /mcp —— 给 Codex 等 AI 工具用的生图、生视频、生音频工具（MCP Streamable HTTP，无会话）。 */
import { handleMcp } from '@/lib/mcp/server'
import { publicGatewayEnabled, gatewayError } from '@/lib/gateway/gateway'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300
export async function POST(req: Request) {
  if (!publicGatewayEnabled()) return gatewayError('chat', 503, '服务暂未开放')
  return handleMcp(req)
}
const notAllowed = () => new Response(null, { status: 405, headers: { Allow: 'POST' } })
export const GET = notAllowed
export const DELETE = notAllowed
