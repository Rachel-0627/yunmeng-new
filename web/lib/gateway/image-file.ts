/**
 * GET /v1/images/file/{token}：用户下载生图结果。token 由 image-link.ts 签发，
 * 本站按 token 里的上游路径向该模型的上游取图，原样流式转给用户（不落盘、不缓存在服务端）。
 */
import { eq } from 'drizzle-orm'
import { db } from '../db'
import { unitModels } from '../db/schema-unit'
import { checkRate } from '../rate-limit'
import { logger } from '../logger'
import { clientIp } from './client-ip'
import { readCredential } from './credentials'
import { egressFetch } from './egress'
import { gatewayError } from './gateway'
import { unitRouteConfig } from '../billing/unit'
import { openImageLink } from './image-link'

const TYPE_OK = /^image\/[a-z0-9.+-]+$|^application\/octet-stream$/i

export async function downloadImage(req: Request, token: string): Promise<Response> {
  const kind = 'chat'
  const ip = clientIp(req.headers)
  try { if (!(await checkRate('img-file:' + ip, 300, 60)).ok) return gatewayError(kind, 429, '请求过于频繁', { 'Retry-After': '30' }) } catch { return gatewayError(kind, 503, '限流服务暂不可用') }
  const link = openImageLink(token)
  if (!link) return gatewayError(kind, 404, '图片链接无效或已过期')
  try {
    const [m] = await db.select({ upstream: unitModels.upstream }).from(unitModels).where(eq(unitModels.modelId, link.modelId))
    if (!m?.upstream) return gatewayError(kind, 404, '图片链接无效或已过期')
    const credential = await readCredential(m.upstream.credentialRef)
    const res = await egressFetch(unitRouteConfig(m.upstream), { method: 'GET', path: link.path, signal: AbortSignal.timeout(120_000), credential, download: true, headers: { Accept: 'image/*' } })
    if (!res.ok || !res.body) { await res.body?.cancel(); return gatewayError(kind, res.status === 404 || res.status === 410 ? 404 : 503, res.status === 404 || res.status === 410 ? '图片已过期' : '暂时无法下载，请稍后再试') }
    const type = (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].trim()
    if (!TYPE_OK.test(type)) { await res.body.cancel(); logger.error('生图下载类型异常', { status: res.status, type: type.slice(0, 60) }); return gatewayError(kind, 503, '上游返回的内容类型异常') }
    return new Response(res.body, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } })
  } catch (e) {
    logger.error('生图下载失败', { detail: e instanceof Error ? e.message.slice(0, 160) : 'unknown' })
    return gatewayError(kind, 503, '暂时无法下载，请稍后再试')
  }
}
