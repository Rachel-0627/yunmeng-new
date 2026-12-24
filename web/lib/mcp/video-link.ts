/**
 * 视频下载链接：/v1/videos/file/{token}，浏览器直接打开即可下载，不用带密钥（Codex 里点链接用）。
 * token = 任务号.过期时间.HMAC；密钥由 AUTH_SECRET 派生（与登录、图片链接分域），24 小时有效。
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
export const VIDEO_LINK_TTL_MS = 24 * 60 * 60 * 1000
function sign(text: string) {
  const secret = process.env.AUTH_SECRET
  if (!secret) throw new Error('AUTH_SECRET 未配置')
  const key = createHash('sha256').update('yunmeng-video-link\0' + secret).digest()
  return createHmac('sha256', key).update(text).digest('base64url')
}
export function signVideoLink(videoId: string, now = Date.now()) {
  const text = videoId + '.' + (now + VIDEO_LINK_TTL_MS)
  return text + '.' + sign(text)
}
/** 返回任务号；格式不对、被改过或已过期都返回 null。 */
export function openVideoLink(token: string, now = Date.now()): string | null {
  const m = /^(video_[0-9a-f]{32})\.(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(token)
  if (!m) return null
  const want = Buffer.from(sign(m[1] + '.' + m[2])), got = Buffer.from(m[3])
  if (want.length !== got.length || !timingSafeEqual(want, got) || Number(m[2]) < now) return null
  return m[1]
}
