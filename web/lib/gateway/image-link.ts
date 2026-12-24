/**
 * 生图结果链接转发：上游返回的图片地址（如 zexitongxue.com/...）不直接给用户，
 * 改写成本站地址 /v1/images/file/{token}，用户下载时由本站向上游取图再转给用户。
 *
 * token = AES-256-GCM 加密的 { 上游路径+查询串, 模型, 过期时间 }，用户既看不到上游地址也无法伪造。
 * 密钥由 AUTH_SECRET 派生（与登录凭证分域）；换 AUTH_SECRET 只会让 24 小时内的旧图片链接失效。
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const IMAGE_LINK_TTL_MS = 24 * 60 * 60 * 1000
type Sealed = { p: string; m: string; e: number }

function linkKey(): Buffer {
  const secret = process.env.AUTH_SECRET
  if (!secret) throw new Error('AUTH_SECRET 未配置')
  return createHash('sha256').update('yunmeng-image-link\0' + secret).digest()
}

export function sealImageLink(path: string, modelId: string, now = Date.now()): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', linkKey(), iv)
  const ct = Buffer.concat([c.update(JSON.stringify({ p: path, m: modelId, e: now + IMAGE_LINK_TTL_MS } satisfies Sealed), 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url')
}

/** 解开 token；被篡改、格式不对或已过期都返回 null。 */
export function openImageLink(token: string, now = Date.now()): { path: string; modelId: string } | null {
  if (!/^[A-Za-z0-9_-]{40,4096}$/.test(token)) return null
  try {
    const raw = Buffer.from(token, 'base64url')
    const d = createDecipheriv('aes-256-gcm', linkKey(), raw.subarray(0, 12))
    d.setAuthTag(raw.subarray(12, 28))
    const v = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')) as Sealed
    if (typeof v.p !== 'string' || typeof v.m !== 'string' || typeof v.e !== 'number' || v.e < now) return null
    return { path: v.p, modelId: v.m }
  } catch { return null }
}

/** 已存到本站的图片用短链接：存储键.过期时间.HMAC。不含上游路径，对话里好读，也不容易被抄错。 */
function signStored(text: string) { return createHmac('sha256', linkKey()).update('stored\0' + text).digest('base64url').slice(0, 22) }
export function signStoredImage(key: string, now = Date.now()): string {
  const text = key + '.' + (now + IMAGE_LINK_TTL_MS)
  return text + '.' + signStored(text)
}
/** 返回存储键；格式不对、被改过或已过期都返回 null。 */
export function openStoredImage(token: string, now = Date.now()): string | null {
  const m = /^([0-9a-f]{64})\.(\d{13})\.([A-Za-z0-9_-]{22})$/.exec(token)
  if (!m || Number(m[2]) < now) return null
  return timingSafeEqual(Buffer.from(signStored(m[1] + '.' + m[2])), Buffer.from(m[3])) ? m[1] : null
}

/**
 * 改写响应里的图片链接：只改与上游同源的 url，换成本站链接；其它字段原样保留。
 * 非同源的地址无法经服务端出口授权取回，原样保留（并记一条日志由调用方决定）。
 */
export function rewriteImageUrls(data: unknown, upstreamOrigin: string, modelId: string, appUrl: string): { data: unknown; foreign: number } {
  if (!Array.isArray(data)) return { data, foreign: 0 }
  const base = appUrl.replace(/\/$/, '')
  let foreign = 0
  const out = data.map(item => {
    if (!item || typeof item !== 'object' || typeof (item as { url?: unknown }).url !== 'string') return item
    const it = item as Record<string, unknown>
    let u: URL
    try { u = new URL(it.url as string) } catch { foreign++; return item }
    if (u.origin !== upstreamOrigin) { foreign++; return item }
    return { ...it, url: base + '/v1/images/file/' + sealImageLink(u.pathname + u.search, modelId) }
  })
  return { data: out, foreign }
}
