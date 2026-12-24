/** 把本地保存的图片、视频发给浏览器。支持分段请求（Range）：Safari 播放视频、拖动进度条都需要。 */
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import type { MediaFile } from './media-store'

/** 单段范围；格式不认识时返回 null（按整个文件返回），超出文件时返回 'bad'。 */
export function parseRange(header: string | null, size: number): { start: number; end: number } | 'bad' | null {
  const m = header ? /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header.trim()) : null
  if (!m || (!m[1] && !m[2])) return null
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  return start > end || start >= size ? 'bad' : { start, end }
}

export function serveMedia(req: Request, file: MediaFile, headers: Record<string, string> = {}): Response {
  const range = parseRange(req.headers.get('range'), file.size)
  const base = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin', ...headers }
  if (range === 'bad') return new Response(null, { status: 416, headers: { ...base, 'Content-Range': 'bytes */' + file.size } })
  const { start, end } = range ?? { start: 0, end: file.size - 1 }
  const body = Readable.toWeb(createReadStream(/* turbopackIgnore: true */ file.path, { start, end })) as ReadableStream<Uint8Array>
  return new Response(body, { status: range ? 206 : 200, headers: { ...base, 'Content-Type': file.type, 'Content-Length': String(end - start + 1), ...(range ? { 'Content-Range': `bytes ${start}-${end}/${file.size}` } : {}) } })
}
