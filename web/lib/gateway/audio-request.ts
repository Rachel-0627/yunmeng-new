/**
 * 音频请求解析、计费规格与上游结果读取（泽西音频格式，文档 zexitongxue.com/docs/seed-audio.html）。纯函数，便于测试。
 *
 * 两类模型由价目表的单位区分：
 *   second  音频生成（seed-audio-1.5）：scenario=text-reading 朗读 / omni-dubbing 配音；按输出秒数，带参考视频走「有参考」价
 *   kchar   语音合成（seed-tts-3.0）：只有 voice_id + prompt；每次请求按千字符向上取整
 *
 * 提交时还不知道成品多长，预扣按上限：朗读按字数估，配音按上游单次最长 6 分钟。完成后按上游的计费数量结算，多扣的退回。
 */
import { RequestFault } from './nonstream-request'

export const AUDIO_STANDARD = '标准', AUDIO_VIDEO_REF = '有参考'
const MIN_HOLD_SECONDS = 10, MAX_OUTPUT_SECONDS = 360, READING_SECONDS_PER_CHAR = 0.6
const MAX_READING_CHARS = 300, MAX_CHARS = 10_000
const FIELDS = { second: ['model', 'prompt', 'voice_id', 'scenario', 'image_urls', 'audio_urls', 'video_urls'], kchar: ['model', 'prompt', 'voice_id'] }
const REFS = { image_urls: 1, audio_urls: 6, video_urls: 1 } as const

export type AudioUnit = keyof typeof FIELDS
export const isAudioUnit = (u: string): u is AudioUnit => u === 'second' || u === 'kchar'
export type ParsedAudio = { model: string; variant: string; units: number; payload: Record<string, unknown> }

/** 千字符档数的上限：汉字等非 ASCII 字符按 2 个算（火山官方口径），上游实际少算时退差。 */
export const heldKchars = (text: string) => Math.max(1, Math.ceil([...text].reduce((n, c) => n + (c.codePointAt(0)! > 0x7f ? 2 : 1), 0) / 1000))
export const heldReadingSeconds = (text: string) => Math.max(MIN_HOLD_SECONDS, Math.ceil([...text].length * READING_SECONDS_PER_CHAR))

function urls(b: Record<string, unknown>, field: keyof typeof REFS): string[] {
  const v = b[field]
  if (v === undefined || v === null) return []
  if (!Array.isArray(v) || v.length > REFS[field] || !v.every(u => typeof u === 'string' && u.length <= 2048 && /^https?:\/\/[^\s]+$/.test(u))) throw new RequestFault(field + ' 必须是最多 ' + REFS[field] + ' 个公网可访问的 http(s) 地址')
  return v as string[]
}

export function parseAudioRequest(body: unknown, unit: AudioUnit): ParsedAudio {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestFault('请求体必须是 JSON 对象')
  const b = body as Record<string, unknown>
  if (typeof b.model !== 'string' || !b.model || b.model.length > 128) throw new RequestFault('缺少 model')
  for (const k of Object.keys(b)) if (!FIELDS[unit].includes(k)) throw new RequestFault('不支持的参数：' + k.slice(0, 40))
  if (typeof b.prompt !== 'string' || !b.prompt.trim() || [...b.prompt].length > MAX_CHARS) throw new RequestFault('prompt 必须是 1–10000 字的文本')
  const voice = b.voice_id ?? undefined
  if (voice !== undefined && (typeof voice !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(voice))) throw new RequestFault('voice_id 必须是字符串')
  const payload: Record<string, unknown> = { prompt: b.prompt, ...(voice === undefined ? {} : { voice_id: voice }) }
  if (unit === 'kchar') {
    if (!voice) throw new RequestFault('缺少 voice_id')
    return { model: b.model, variant: AUDIO_STANDARD, units: heldKchars(b.prompt), payload }
  }
  const image = urls(b, 'image_urls'), audio = urls(b, 'audio_urls'), video = urls(b, 'video_urls')
  payload.scenario = b.scenario
  if (b.scenario === 'text-reading') {
    if (!voice) throw new RequestFault('朗读需要 voice_id')
    if (image.length || audio.length || video.length) throw new RequestFault('朗读不支持参考素材，请用 omni-dubbing')
    if ([...b.prompt].length > MAX_READING_CHARS) throw new RequestFault('朗读最多 ' + MAX_READING_CHARS + ' 字')
    return { model: b.model, variant: AUDIO_STANDARD, units: heldReadingSeconds(b.prompt), payload }
  }
  if (b.scenario !== 'omni-dubbing') throw new RequestFault('scenario 只能是 text-reading 或 omni-dubbing')
  if (image.length && (audio.length || video.length)) throw new RequestFault('参考图不能和参考音频、参考视频一起用')
  if (image.length) payload.image_urls = image
  if (audio.length) payload.audio_urls = audio
  if (video.length) payload.video_urls = video
  return { model: b.model, variant: video.length ? AUDIO_VIDEO_REF : AUDIO_STANDARD, units: MAX_OUTPUT_SECONDS, payload }
}

export type AudioStatus = 'queued' | 'in_progress' | 'completed' | 'failed'
export type UpstreamAudio = { status: AudioStatus; units: number | null; duration: number | null; usage: unknown; error: string | null; unpaid: boolean }
const STATUS: Record<string, AudioStatus> = { pending: 'queued', processing: 'in_progress', completed: 'completed', failed: 'failed' }
const positive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null

/** 创建响应：data[0].task_id。 */
export function audioTaskId(raw: unknown): string | null {
  const data = (raw as { data?: unknown } | null)?.data
  const id = Array.isArray(data) ? (data[0] as { task_id?: unknown } | undefined)?.task_id : undefined
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null
}
/** 查询响应；状态不认识时返回 null。units 是上游的计费数量，读不出为 null（由调用方转核对，不按上限收）。 */
export function readAudioTask(raw: unknown, unit: AudioUnit): UpstreamAudio | null {
  const d = (raw as { data?: unknown } | null)?.data as Record<string, unknown> | undefined
  const status = d && typeof d === 'object' && typeof d.status === 'string' && Object.hasOwn(STATUS, d.status) ? STATUS[d.status] : null
  if (!d || !status) return null
  const usage = (d.usage && typeof d.usage === 'object' ? d.usage : {}) as Record<string, unknown>
  const duration = positive(usage.output_audio_duration)
  const billed = unit === 'kchar' ? positive(usage.billable_thousand_characters) : positive(usage.billing_seconds) ?? duration
  const message = (d.error as { message?: unknown } | null | undefined)?.message
  return { status, units: billed === null ? null : Math.ceil(billed), duration, usage: d.usage, error: typeof message === 'string' ? message.replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***').slice(0, 500) : null, unpaid: d.billing_status === 'insufficient_quota' }
}
