/**
 * 对话里直接显示的预览图：最长边 1024 的 JPEG，约一两百 KB。
 * 不直接放原图：它会随会话反复发送，几张大图就会超过网关 16MB 的请求上限。原图用下载链接。
 */
import { logger } from '../logger'
import { openImageLink } from '../gateway/image-link'
import { imageKey, openMedia } from '../gateway/media-store'

export type PreviewContent = { type: 'image'; data: string; mimeType: 'image/jpeg' }

let queue: Promise<unknown> = Promise.resolve()
/** 逐张处理：解码大图很占内存，服务器内存小。 */
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job)
  queue = run.catch(() => {})
  return run
}

async function previewOf(url: string): Promise<PreviewContent | null> {
  const link = openImageLink(url.split('/').pop() ?? '')
  const file = link && await openMedia(imageKey(link.modelId, link.path))
  if (!file) return null
  const { default: sharp } = await import('sharp')
  sharp.cache(false); sharp.concurrency(1)
  const out = await sharp(file.path, { limitInputPixels: 50_000_000 }).rotate().resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 80 }).toBuffer()
  return { type: 'image', data: out.toString('base64'), mimeType: 'image/jpeg' }
}

/** 做不出预览就跳过，只给链接；预览失败不影响已付费的结果。 */
export async function previewImages(urls: string[]): Promise<PreviewContent[]> {
  const out: PreviewContent[] = []
  for (const url of urls) {
    try { const p = await oneAtATime(() => previewOf(url)); if (p) out.push(p) } catch (e) { logger.error('预览图生成失败', { detail: e instanceof Error ? e.message.slice(0, 160) : 'unknown' }) }
  }
  return out
}
