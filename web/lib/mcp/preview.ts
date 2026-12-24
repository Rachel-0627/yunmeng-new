/**
 * 对话里直接显示的预览图：最长边 1024（超过 4 张时 640）的 JPEG，约一两百 KB。
 * 不直接放原图：它会随会话反复发送，几张大图就会超过网关 16MB 的请求上限。原图用下载链接。
 */
import { logger } from '../logger'
import { openImageLink, openStoredImage } from '../gateway/image-link'
import { imageKey, openMedia } from '../gateway/media-store'

export type PreviewContent = { type: 'image'; data: string; mimeType: 'image/jpeg'; _meta: { 'yunmeng/url': string } }
/** Codex 给界面的单次工具结果上限是 1MB，超过会整个变成文字；留出余量，放不下的图只给链接。 */
const MAX_TOTAL = 900_000

let queue: Promise<unknown> = Promise.resolve()
/** 逐张处理：解码大图很占内存，服务器内存小。 */
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job)
  queue = run.catch(() => {})
  return run
}

async function previewOf(url: string, side: number): Promise<PreviewContent | null> {
  const token = url.split('/').pop() ?? '', link = openImageLink(token)
  const key = openStoredImage(token) ?? (link && imageKey(link.modelId, link.path))
  const file = key && await openMedia(key)
  if (!file) return null
  const { default: sharp } = await import('sharp')
  sharp.cache(false); sharp.concurrency(1)
  const out = await sharp(file.path, { limitInputPixels: 50_000_000 }).rotate().resize(side, side, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 80 }).toBuffer()
  return { type: 'image', data: out.toString('base64'), mimeType: 'image/jpeg', _meta: { 'yunmeng/url': url } }
}

/** 做不出预览就跳过，只给链接；预览失败不影响已付费的结果。 */
export async function previewImages(urls: string[]): Promise<PreviewContent[]> {
  const out: PreviewContent[] = [], side = urls.length > 4 ? 640 : 1024
  let total = 0
  for (const url of urls) {
    try { const p = await oneAtATime(() => previewOf(url, side)); if (p && (total += p.data.length) <= MAX_TOTAL) out.push(p) } catch (e) { logger.error('预览图生成失败', { detail: e instanceof Error ? e.message.slice(0, 160) : 'unknown' }) }
  }
  return out
}
