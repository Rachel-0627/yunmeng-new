/**
 * GET /v1/images/file/{token}：用户下载生图结果。token 由 image-link.ts 签发，
 * 生成时已由 storeImages 存到本站的（见 media-store.ts）直接从本地发；没存到的按 token 里的上游路径实时向上游取图转发。
 */
import { open } from 'node:fs/promises'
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
import { openImageLink, openStoredImage, signStoredImage } from './image-link'
import { imageKey, openMedia, saveMedia } from './media-store'
import { serveMedia } from './media-serve'

const TYPE_OK = /^image\/[a-z0-9.+-]+$|^application\/octet-stream$/i

const STORE_WAIT_MS = 30_000

async function fetchUpstream(modelId: string, path: string): Promise<Response | null> {
  const [m] = await db.select({ upstream: unitModels.upstream }).from(unitModels).where(eq(unitModels.modelId, modelId))
  if (!m?.upstream) return null
  const credential = await readCredential(m.upstream.credentialRef)
  return egressFetch(unitRouteConfig(m.upstream), { method: 'GET', path, signal: AbortSignal.timeout(120_000), credential, download: true, headers: { Accept: 'image/*' } })
}

/** 出图后立刻把图片取回本站。最多等 30 秒，没存完就在后台继续；存不下来不影响返回结果。 */
export async function storeImages(data: unknown): Promise<void> {
  if (!Array.isArray(data)) return
  const saves = data.map(item => {
    const url = (item as { url?: unknown } | null)?.url
    const link = typeof url === 'string' ? openImageLink(url.split('/').pop() ?? '') : null
    return link && saveMedia(imageKey(link.modelId, link.path), 'image', async () => await fetchUpstream(link.modelId, link.path) ?? new Response(null, { status: 404 }))
  })
  let timer: NodeJS.Timeout | undefined
  await Promise.race([Promise.all(saves), new Promise(r => { timer = setTimeout(r, STORE_WAIT_MS) })])
  clearTimeout(timer)
}

/** 已存到本站的图片开头 256 KB（够读宽高）；没存到返回 null。 */
export async function storedImageHead(url: string): Promise<Buffer | null> {
  const link = openImageLink(url.slice(url.lastIndexOf('/') + 1)), file = link && await openMedia(imageKey(link.modelId, link.path))
  if (!file) return null
  const f = await open(/* turbopackIgnore: true */ file.path, 'r')
  try { const b = Buffer.alloc(Math.min(file.size, 256 * 1024)), { bytesRead } = await f.read(b, 0, b.length, 0); return b.subarray(0, bytesRead) } finally { await f.close() }
}

/** 图片已存到本站时，把加密长链接换成短链接；没存到的原样返回。 */
export async function shortImageUrl(url: string): Promise<string> {
  const at = url.lastIndexOf('/') + 1, link = openImageLink(url.slice(at))
  const key = link && imageKey(link.modelId, link.path)
  return key && await openMedia(key) ? url.slice(0, at) + signStoredImage(key) : url
}

export async function downloadImage(req: Request, token: string): Promise<Response> {
  const kind = 'chat'
  const ip = clientIp(req.headers)
  try { if (!(await checkRate('img-file:' + ip, 300, 60)).ok) return gatewayError(kind, 429, '请求过于频繁', { 'Retry-After': '30' }) } catch { return gatewayError(kind, 503, '限流服务暂不可用') }
  const key = openStoredImage(token)
  if (key) {
    const file = await openMedia(key)
    return file ? serveMedia(req, file) : gatewayError(kind, 404, '图片已经取不到了，请联系客服')
  }
  const link = openImageLink(token)
  if (!link) return gatewayError(kind, 404, '图片链接无效或已过期')
  try {
    const stored = await openMedia(imageKey(link.modelId, link.path))
    if (stored) return serveMedia(req, stored)
    const res = await fetchUpstream(link.modelId, link.path)
    if (!res) return gatewayError(kind, 404, '图片链接无效或已过期')
    if (!res.ok || !res.body) {
      await res.body?.cancel(); logger.error('生图下载：上游取不到图片', { status: res.status })
      const gone = res.status === 404 || res.status === 410
      return gatewayError(kind, gone ? 404 : 503, gone ? '图片已经取不到了，请联系客服' : '暂时无法下载，请稍后再试')
    }
    const type = (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].trim()
    if (!TYPE_OK.test(type)) { await res.body.cancel(); logger.error('生图下载类型异常', { status: res.status, type: type.slice(0, 60) }); return gatewayError(kind, 503, '上游返回的内容类型异常') }
    return new Response(res.body, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } })
  } catch (e) {
    logger.error('生图下载失败', { detail: e instanceof Error ? e.message.slice(0, 160) : 'unknown' })
    return gatewayError(kind, 503, '暂时无法下载，请稍后再试')
  }
}
