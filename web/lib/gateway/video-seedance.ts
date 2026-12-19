/**
 * 泽西 Seedance 视频格式（seedance-select 分组，文档 zexitongxue.com/docs/seedance-select.html）。
 * 请求和 OpenAI Videos 不同：duration（整数秒）、resolution（480p/720p/1080p/4k）、ratio、content[] 多模态参考；
 * 结果 status 为 queued/running/succeeded/failed，成片地址在 content.video_url（泽西域名，由本站下载接口转发）。
 *
 * 只放行确定计费的参数：frames（按帧，与 duration 二选一）、draft/升级、编辑延长、tools、callback_url
 * （会把泽西地址发给第三方）、service_tier、return_last_frame（尾帧地址需另做转发）暂不开放。
 */
import { RequestFault } from './nonstream-request'
import { MAX_SECONDS, VIDEO_REF_MIN_SECONDS, type ParsedVideo } from './video-request'

const RATIOS = new Set(['16:9', '9:16', '4:3', '3:4', '1:1', '21:9', 'adaptive'])
const RESOLUTIONS: Record<string, string> = { '480p': '480p', '720p': '720p', '1080p': '1080p', '4k': '2160p', '2160p': '2160p' }
const IMAGE_ROLES = new Set(['reference_image', 'first_frame', 'last_frame'])
const ALLOWED = ['model', 'prompt', 'content', 'duration', 'resolution', 'ratio', 'generate_audio', 'seed', 'watermark', 'camera_fixed', 'negative_prompt']
const httpsUrl = (u: unknown) => typeof u === 'string' && u.length <= 2048 && /^https?:\/\/[^\s]+$/.test(u)

export type RefCounts = { image: number; video: number; audio: number }
export type RefLimits = { image?: number; video?: number; audio?: number; total?: number }

function parseContent(raw: unknown): { items: unknown[]; hasVideo: boolean; hasText: boolean; counts: RefCounts } {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 60) throw new RequestFault('content 必须是 1–60 项的数组')
  let hasVideo = false, hasText = false
  const counts: RefCounts = { image: 0, video: 0, audio: 0 }
  const items = raw.map((it) => {
    const o = it as Record<string, unknown>
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new RequestFault('content 每一项必须是对象')
    if (o.type === 'text') { if (typeof o.text !== 'string' || !o.text.trim() || o.text.length > 32000) throw new RequestFault('content 文本无效'); hasText = true; return { type: 'text', text: o.text } }
    const media = o.type === 'image_url' ? 'image_url' : o.type === 'video_url' ? 'video_url' : o.type === 'audio_url' ? 'audio_url' : null
    if (!media) throw new RequestFault('content 的 type 只能是 text、image_url、video_url、audio_url')
    const url = (o[media] as Record<string, unknown> | undefined)?.url
    if (!httpsUrl(url)) throw new RequestFault('content 里的 ' + media + '.url 必须是公网可访问的 http(s) 地址')
    const role = o.role
    const okRole = media === 'image_url' ? (role === undefined || IMAGE_ROLES.has(String(role))) : role === undefined || role === (media === 'video_url' ? 'reference_video' : 'reference_audio')
    if (!okRole) throw new RequestFault('content 的 role 无效：' + String(role).slice(0, 40))
    if (media === 'video_url') hasVideo = true
    counts[media === 'image_url' ? 'image' : media === 'video_url' ? 'video' : 'audio']++
    return { type: media, ...(role === undefined ? {} : { role }), [media]: { url } }
  })
  return { items, hasVideo, hasText, counts }
}

export function parseSeedanceRequest(body: unknown): ParsedVideo {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestFault('请求体必须是 JSON 对象')
  const b = body as Record<string, unknown>
  for (const k of Object.keys(b)) if (!ALLOWED.includes(k)) throw new RequestFault('不支持的参数：' + k.slice(0, 40))
  if (typeof b.model !== 'string' || !b.model || b.model.length > 128) throw new RequestFault('缺少 model')
  const payload: Record<string, unknown> = {}
  let hasVideoReference = false, refCounts: RefCounts = { image: 0, video: 0, audio: 0 }
  if (b.content !== undefined) {
    const c = parseContent(b.content); payload.content = c.items; hasVideoReference = c.hasVideo; refCounts = c.counts
    if (!c.hasText && (typeof b.prompt !== 'string' || !b.prompt.trim())) throw new RequestFault('请提供 prompt 或 content 中的文本')
  } else if (typeof b.prompt !== 'string' || !b.prompt.trim()) throw new RequestFault('prompt 必须是 1–32000 字的文本')
  if (b.prompt !== undefined) { if (typeof b.prompt !== 'string' || b.prompt.length > 32000) throw new RequestFault('prompt 必须是 1–32000 字的文本'); payload.prompt = b.prompt }
  const duration = b.duration === undefined || b.duration === null ? 5 : Number(b.duration)
  if (!Number.isSafeInteger(duration) || duration < 1 || duration > MAX_SECONDS) throw new RequestFault('duration 必须是 1–' + MAX_SECONDS + ' 的整数秒')
  // 有视频参考时最少按 5 秒计费，泽西 Mini 也要求至少输出 5 秒：不足 5 秒直接按 5 秒生成，用户拿到的就是付费的时长。
  const seconds = hasVideoReference ? Math.max(duration, VIDEO_REF_MIN_SECONDS) : duration
  payload.duration = seconds
  const res = typeof b.resolution === 'string' ? RESOLUTIONS[b.resolution.toLowerCase()] : undefined
  if (!res) throw new RequestFault('请指定 resolution：480p、720p、1080p 或 4k')
  payload.resolution = res === '2160p' ? '4k' : res
  if (b.ratio !== undefined) { if (typeof b.ratio !== 'string' || !RATIOS.has(b.ratio)) throw new RequestFault('ratio 可选 16:9、9:16、4:3、3:4、1:1、21:9'); payload.ratio = b.ratio }
  for (const k of ['generate_audio', 'watermark', 'camera_fixed'] as const) if (b[k] !== undefined) { if (typeof b[k] !== 'boolean') throw new RequestFault(k + ' 必须是 true/false'); payload[k] = b[k] }
  if (b.seed !== undefined) { if (!Number.isSafeInteger(b.seed)) throw new RequestFault('seed 必须是整数'); payload.seed = b.seed }
  if (b.negative_prompt !== undefined) { if (typeof b.negative_prompt !== 'string' || b.negative_prompt.length > 4000) throw new RequestFault('negative_prompt 无效'); payload.negative_prompt = b.negative_prompt }
  return { model: b.model, seconds, hasVideoReference, resolution: res, refCounts, payload }
}

const REF_LABEL: Record<keyof RefLimits, string> = { image: '参考图片', video: '参考视频', audio: '参考音频', total: '参考素材总数' }
/** 上游配置里的 refLimits 是否合法：只允许 image/video/audio/total，值为 0–100 的整数。 */
export function validRefLimits(r: unknown) {
  return !!r && typeof r === 'object' && !Array.isArray(r) && Object.entries(r).every(([k, v]) => ['image', 'video', 'audio', 'total'].includes(k) && Number.isSafeInteger(v) && v >= 0 && v <= 100)
}

/** 按模型的参考素材上限（unit_models.upstream.refLimits，缺省不限）。超出返回给用户的说明。 */
export function refLimitError(c: RefCounts | undefined, limits: RefLimits | undefined) {
  if (!c || !limits) return null
  const have: Record<keyof RefLimits, number> = { ...c, total: c.image + c.video + c.audio }
  for (const k of ['image', 'video', 'audio', 'total'] as const) {
    const max = limits[k]
    if (max !== undefined && have[k] > max) return '该模型' + REF_LABEL[k] + '最多 ' + max + ' 个，本次 ' + have[k] + ' 个'
  }
  return null
}

const DONE = new Set(['succeeded', 'success', 'completed']), FAILED = new Set(['failed', 'failure', 'error', 'cancelled', 'canceled', 'expired'])
/** 泽西任务 → 本站统一字段（completed/failed/in_progress/queued，秒数取计费秒），并取出成片地址供下载转发。 */
export function normalizeSeedance(raw: unknown): { video: Record<string, unknown>; videoUrl: string | null } {
  const v = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const s = String(v.status ?? '').toLowerCase()
  const status = DONE.has(s) ? 'completed' : FAILED.has(s) ? 'failed' : s === 'running' || s === 'processing' || s === 'in_progress' ? 'in_progress' : 'queued'
  const usage = v.usage && typeof v.usage === 'object' ? v.usage as Record<string, unknown> : {}
  const seconds = usage.billing_seconds ?? usage.output_video_duration ?? v.duration ?? null
  const content = v.content && typeof v.content === 'object' ? v.content as Record<string, unknown> : {}
  // 回调里在 content.video_url；查询接口在顶层 video_url（另有 url/download_url 同值）
  const pick = [content.video_url, v.video_url, v.download_url, v.url].find(x => typeof x === 'string')
  const videoUrl = typeof pick === 'string' ? pick : null
  return { video: { id: v.id ?? v.task_id, status, seconds, size: v.resolution ?? null, progress: v.progress ?? null, created_at: v.created_at ?? null, completed_at: v.completed_at ?? v.updated_at ?? null, error: v.error, usage: v.usage }, videoUrl }
}

/** 成片地址 → 上游同源下载路径；不是上游同一域名的地址一律不转发（防止被引去访问其他站点）。 */
export function seedanceMediaPath(origin: string, url: string | null): string | null {
  if (!url) return null
  try { const u = new URL(url); return u.origin === new URL(origin).origin && !u.username && !u.password ? u.pathname + u.search : null } catch { return null }
}
