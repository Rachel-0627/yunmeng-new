/**
 * 生视频请求解析与计费规格（从 videos.ts 拆出，纯函数，便于测试）。
 *
 * 参考素材：input_reference 只接受一个
 *   {"image_url": "https://… 或 data:image/…"} / {"file_id": "…"}   图片参考 —— 按「无视频参考」价
 *   {"video_url": "https://…"}                                     视频参考 —— 按「<规格> 有参考」价，成片最少按 5 秒
 * 价目表里的「有参考」档专指有视频参考（Seedance 规则：只有图片或音频参考按无视频算）。
 */
import { RequestFault } from './nonstream-request'

export const MAX_SECONDS = 60
/** 有视频参考时成片最少按这么多秒计费（预扣和结算都用它）。 */
export const VIDEO_REF_MIN_SECONDS = 5
export const REF_SUFFIX = ' 有参考'

/** resolution：上游直接给清晰度档（如 Seedance 的 480p），优先于按 size 换算。 */
export type ParsedVideo = { model: string; seconds: number; hasVideoReference: boolean; resolution?: string; refCounts?: { image: number; video: number; audio: number }; payload: Record<string, unknown> }

function parseReference(r: unknown): { ref: Record<string, string>; video: boolean } {
  const o = r as Record<string, unknown>
  const keys = o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o) : []
  const k = keys.length === 1 ? keys[0] : ''
  if (k === 'file_id' && typeof o.file_id === 'string' && o.file_id.length <= 200) return { ref: { file_id: o.file_id }, video: false }
  if (k === 'image_url' && typeof o.image_url === 'string' && o.image_url.length <= 20971520 && /^(https:\/\/|data:image\/)/.test(o.image_url)) return { ref: { image_url: o.image_url }, video: false }
  if (k === 'video_url' && typeof o.video_url === 'string' && o.video_url.length <= 2048 && /^https:\/\/[^\s]+$/.test(o.video_url)) return { ref: { video_url: o.video_url }, video: true }
  throw new RequestFault('input_reference 需为 {"image_url": "https://… 或 data:image/…"}、{"file_id": "…"} 或 {"video_url": "https://…"}')
}

export function parseVideoRequest(body: unknown): ParsedVideo {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestFault('请求体必须是 JSON 对象')
  const b = body as Record<string, unknown>
  if (typeof b.model !== 'string' || !b.model || b.model.length > 128) throw new RequestFault('缺少 model')
  if (typeof b.prompt !== 'string' || !b.prompt.trim() || b.prompt.length > 32000) throw new RequestFault('prompt 必须是 1–32000 字的文本')
  const raw = b.seconds === undefined || b.seconds === null ? '4' : String(b.seconds)
  if (!/^[1-9][0-9]?$/.test(raw) || Number(raw) > MAX_SECONDS) throw new RequestFault('seconds 必须是 1–' + MAX_SECONDS + ' 的整数')
  const payload: Record<string, unknown> = { prompt: b.prompt, seconds: raw }
  if (b.size !== undefined && b.size !== null) {
    if (typeof b.size !== 'string' || !/^[0-9]{2,5}x[0-9]{2,5}$/.test(b.size)) throw new RequestFault('size 格式应为 宽x高，如 1280x720')
    payload.size = b.size
  }
  let hasVideoReference = false
  if (b.input_reference !== undefined && b.input_reference !== null) {
    const { ref, video } = parseReference(b.input_reference)
    payload.input_reference = ref
    hasVideoReference = video
  }
  for (const k of Object.keys(b)) if (!['model', 'prompt', 'seconds', 'size', 'input_reference'].includes(k)) throw new RequestFault('不支持的参数：' + k.slice(0, 40))
  return { model: b.model, seconds: Number(raw), hasVideoReference, payload }
}

/**
 * 规格：价目表的列名可以是 size（1280x720）、清晰度（720p，按短边换算）或「标准」，
 * 有视频参考时优先匹配「<规格> 有参考」。只有一个规格时直接使用。
 */
export function pickVideoVariant(prices: Record<string, string>, p: Pick<ParsedVideo, 'hasVideoReference' | 'payload' | 'resolution'>) {
  const keys = Object.keys(prices)
  const size = typeof p.payload.size === 'string' ? p.payload.size : null
  const bases = p.resolution ? [p.resolution] : size ? [size, Math.min(...size.split('x').map(Number)) + 'p'] : []
  bases.push('标准')
  const tries = p.hasVideoReference ? bases.flatMap(b => [b + REF_SUFFIX, b]) : bases
  for (const t of tries) if (prices[t] !== undefined) return t
  if (keys.length === 1) return keys[0]
  if (p.resolution) throw new RequestFault('resolution ' + p.resolution + ' 没有对应价格，可选：' + keys.join('、'))
  if (!size) throw new RequestFault('请通过 size 指定规格（如 1280x720），可选：' + keys.join('、'))
  throw new RequestFault('size ' + size + ' 没有对应价格，可选：' + keys.join('、'))
}

/** 计费秒数下限：有视频参考的规格最少 5 秒，其余 1 秒。 */
export const minBillableSeconds = (variant: string) => variant.endsWith(REF_SUFFIX) ? VIDEO_REF_MIN_SECONDS : 1
/** 预扣秒数：请求秒数，但不低于该规格的计费下限。 */
export const heldSeconds = (seconds: number, variant: string) => Math.max(seconds, minBillableSeconds(variant))
/** 结算秒数：以上游实际时长为准，不低于计费下限、不超过预扣；读不到时长按预扣。 */
export function settledSeconds(held: number, actual: unknown, variant: string) {
  const n = Number.parseInt(String(actual ?? ''), 10)
  if (!Number.isSafeInteger(n) || n <= 0) return held
  return Math.min(held, Math.max(n, minBillableSeconds(variant)))
}

/** 模型时长范围（上游配置 upstream.minSeconds / maxSeconds，缺省 = 不限）。超范围返回给用户的说明。 */
export function secondsRangeError(seconds: number, min?: number | null, max?: number | null) {
  min = min ?? null; max = max ?? null
  if ((min !== null && seconds < min) || (max !== null && seconds > max)) return '该模型的 seconds 需在 ' + (min ?? 1) + '–' + (max ?? MAX_SECONDS) + ' 秒之间'
  return null
}
