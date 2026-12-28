/**
 * 很大的请求体（多半是 Codex 会话里攒下的图片：每次提问、压缩都会把整个会话重发一遍）。
 *
 * 图片是 base64，几十张就有十几 MB，但只占很少 Token，所以客户端常常还没到自动压缩就先超过体积上限，
 * 而压缩本身也要把整个会话发一遍，会话就此卡死。这里边接收边去掉较早的图片，留下文字和最近的图片。
 * 在解析 JSON 之前直接按字节处理：不管收到多大，内存里最多留约 16MB；网站容器内存很小，大字符串解析后又会占几倍内存。
 */
import { RequestFault, object } from './nonstream-request'

const MB = 1024 * 1024
/** 最多接收 128MB（被去掉的图片不占内存）；去掉图片后仍不能超过 16MB。 */
export const RECEIVE_MAX_BYTES = 128 * MB
export const LIVE_MAX_REQUEST_BYTES = 16 * MB
/** 超过上限后留到约 10MB 以内。按 4MB 一档去掉，会话继续变长时去掉的部分不会每次都变，上游缓存还能用上。 */
const KEEP_BYTES = 10 * MB, STEP_BYTES = 4 * MB
export const MAX_IMAGES = 100
const KEEP_IMAGES = 80, STEP_IMAGES = 20

const MARK = 'yunmeng:dropped-media', MARK_BYTES = Buffer.from(MARK)
const NOTE = '[较早的图片已省略：会话体积超过云梦单次上限]'

export class BodyTooLarge extends RequestFault {}

/** 去掉图片后仍超过 8MB 的，从解析到上游开始回复，一次只处理一个，避免几个大请求同时把内存用完。 */
const QUEUE_AT = 8 * MB, QUEUE_WAIT_MS = 60_000, HOLD_MS = 60_000
let tail: Promise<void> = Promise.resolve()
export class Busy extends Error {}
async function acquire(): Promise<() => void> {
  const before = tail
  let release!: () => void
  const mine = new Promise<void>(r => { release = r })
  tail = before.then(() => mine)
  let timer: ReturnType<typeof setTimeout> | undefined
  const ok = await Promise.race([before.then(() => true), new Promise<false>(r => { timer = setTimeout(() => r(false), QUEUE_WAIT_MS) })])
  clearTimeout(timer)
  if (!ok) { release(); throw new Busy() }
  // 上游迟迟不回复的请求不能一直占着
  const hold = setTimeout(release, HOLD_MS)
  return () => { clearTimeout(hold); release() }
}

type Span = { from: number; to: number }
const QUOTE = 0x22, BACKSLASH = 0x5c, COMMA = 0x2c
const SCAN_BYTES = 2 * MB, TAIL = Buffer.alloc(32, 0x20)
const OPENERS = ['"data:image/', '"data":"', '"result":"'].map(s => Buffer.from(s))
function isBase64(b: Buffer, from: number, to: number) {
  for (let i = from; i < to; i++) {
    const c = b[i]
    if (!((c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x2f && c <= 0x39) || c === 0x2b || c === 0x3d)) return false
  }
  return true
}
/**
 * 找出 JSON 片段里内嵌的图片数据（字符串内容，不含引号），按先后顺序。文字里引用的 JSON 带转义引号，不会匹配。
 * open 是还没收全的位置：从那里起的内容要等后面的数据到了再看。
 */
function findMedia(b: Buffer): { spans: Span[]; open: number } {
  const spans: Span[] = []
  // 片段末尾可能切断开头标记，留一小段
  let open = Math.max(0, b.length - 32)
  for (const [i, opener] of OPENERS.entries()) {
    for (let at = b.indexOf(opener); at >= 0; at = b.indexOf(opener, at + opener.length)) {
      if (at > 0 && b[at - 1] === BACKSLASH) continue
      const from = i === 0 ? at + 1 : at + opener.length
      const to = b.indexOf(QUOTE, from)
      // 从前一个字节留起，下次还要看它是不是转义符
      if (to < 0) { open = Math.min(open, Math.max(0, at - 1)); break }
      let data = from
      if (i === 0) {
        const comma = b.indexOf(COMMA, from)
        if (comma < 0 || comma > from + 100 || comma > to) continue
        data = comma + 1
      } else if (to - from < 1024) continue
      if (!isBase64(b, data, to)) continue
      // 正好收在末尾那一小段里：整张留到下次
      if (to > open) open = Math.min(open, Math.max(0, at - 1))
      else spans.push({ from, to })
    }
  }
  return { spans: spans.filter(x => x.to <= open).sort((x, y) => x.from - y.from), open }
}

/** 要去掉最早的几张。sizes 是每张的字节数，bytes 是收到的总字节数。 */
function dropCount(sizes: number[], bytes: number): number {
  let n = sizes.length > MAX_IMAGES ? Math.ceil((sizes.length - KEEP_IMAGES) / STEP_IMAGES) * STEP_IMAGES : 0
  if (bytes > LIVE_MAX_REQUEST_BYTES) {
    const goal = Math.ceil((bytes - KEEP_BYTES) / STEP_BYTES) * STEP_BYTES
    let dropped = sizes.slice(0, n).reduce((s, x) => s + x, 0)
    while (n < sizes.length && dropped < goal) {
      // 最近一张多半是用户刚发的，能留就留
      if (n === sizes.length - 1 && bytes - dropped <= LIVE_MAX_REQUEST_BYTES) break
      dropped += sizes[n]; n++
    }
  }
  return n
}

/** 边接收边拆成「文字、图片、文字……」，超过上限就先丢掉最早的图片数据。 */
class Trimmer {
  private pieces: Buffer[] = []
  /** 每张图片在 pieces 里的位置和大小 */
  private media: { at: number; size: number }[] = []
  private dropped = 0
  private droppedBytes = 0
  private pending: Buffer[] = []
  private pendingBytes = 0
  private scanAt = SCAN_BYTES
  received = 0

  push(chunk: Uint8Array) {
    this.received += chunk.byteLength
    if (this.received > RECEIVE_MAX_BYTES) throw new BodyTooLarge('请求体超过 ' + RECEIVE_MAX_BYTES / MB + 'MB')
    this.pending.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)); this.pendingBytes += chunk.byteLength
    if (this.pendingBytes >= this.scanAt) this.scan(false)
  }
  private scan(last: boolean) {
    const b = Buffer.concat(this.pending)
    const found = findMedia(last ? Buffer.concat([b, TAIL]) : b), open = last ? b.length : found.open
    let at = 0
    for (const s of found.spans) {
      if (s.to > open) break
      this.pieces.push(b.subarray(at, s.from))
      this.media.push({ at: this.pieces.push(b.subarray(s.from, s.to)) - 1, size: s.to - s.from })
      at = s.to
    }
    this.pieces.push(b.subarray(at, open))
    // 复制出来，免得一小段尾巴占着整块内存
    const rest = Buffer.from(b.subarray(open))
    this.pending = [rest]; this.pendingBytes = rest.length
    this.scanAt = rest.length + SCAN_BYTES
    // 后面只会收到更多，现在就该去掉的到最后一定也要去掉；最近一张先留着
    if (this.received > LIVE_MAX_REQUEST_BYTES) while (this.dropped < this.media.length - 1 && this.droppedBytes < this.received - KEEP_BYTES) this.drop()
    if (this.received - this.droppedBytes - this.pendingBytes - this.mediaBytes() > LIVE_MAX_REQUEST_BYTES) throw new BodyTooLarge('文字超过 ' + LIVE_MAX_REQUEST_BYTES / MB + 'MB')
  }
  private mediaBytes() { return this.media.slice(this.dropped).reduce((s, x) => s + x.size, 0) }
  private drop() { const m = this.media[this.dropped++]; this.pieces[m.at] = MARK_BYTES; this.droppedBytes += m.size }
  finish(): { raw: Buffer; dropped: number; images: number } {
    this.scan(true)
    const n = dropCount(this.media.map(m => m.size), this.received)
    while (this.dropped < n) this.drop()
    const raw = Buffer.concat(this.pieces)
    this.pieces = []
    if (raw.length > LIVE_MAX_REQUEST_BYTES) throw new BodyTooLarge('去掉图片后请求体仍超过 ' + LIVE_MAX_REQUEST_BYTES / MB + 'MB')
    return { raw, dropped: this.dropped, images: this.media.length }
  }
}

type Json = Record<string, unknown>
/** 把被去掉的图片换成一句说明；各协议的图片都是内容数组里的一项。 */
function replaceDropped(value: unknown, textType: string, depth = 0): unknown {
  if (depth > 64) throw new RequestFault('请求结构嵌套过深')
  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      if (!v || typeof v !== 'object') return
      const o = v as Json
      if (o.type === 'image_generation_call' && o.result === MARK) value[i] = { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: NOTE }] }
      else if (holdsMark(o)) value[i] = { type: textType, text: NOTE }
      else replaceDropped(o, textType, depth + 1)
    })
  } else if (value && typeof value === 'object') for (const v of Object.values(value)) replaceDropped(v, textType, depth + 1)
  return value
}
/** 图片项本身：{image_url:"…"}、{image_url:{url:"…"}}、{source:{data:"…"}}、{input_audio:{data:"…"}} */
const holdsMark = (o: Json) => Object.values(o).some(v => v === MARK || (v !== null && typeof v === 'object' && !Array.isArray(v) && Object.values(v).includes(MARK)))

export type LiveBody = { value: unknown; bytes: number; received: number; images: number; dropped: number; release: () => void }

/**
 * 读取并解析对话请求；过大时去掉较早的图片。bytes 是处理后的体积，received、images 是收到的体积和图片数。
 * 请求交给上游后要调用 release，让下一个大请求进来。
 */
export async function readLiveBody(body: ReadableStream<Uint8Array> | null, textType: string): Promise<LiveBody> {
  if (!body) throw new RequestFault('缺少请求体')
  const reader = body.getReader(), trimmer = new Trimmer()
  try {
    while (true) { const { done, value } = await reader.read(); if (done) break; trimmer.push(value) }
  } finally { try { await reader.cancel() } catch { /* 已结束 */ } reader.releaseLock() }
  const { raw, dropped, images } = trimmer.finish(), received = trimmer.received
  const release = raw.length > QUEUE_AT ? await acquire() : () => {}
  try {
    let text: string
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(raw) } catch { throw new RequestFault('请求体不是有效 UTF-8') }
    let value: unknown
    try { value = JSON.parse(text) } catch { throw new RequestFault('请求体不是有效 JSON') }
    if (dropped) replaceDropped(object(value), textType)
    return { value, bytes: raw.length, received, images, dropped, release }
  } catch (e) { release(); throw e }
}

/** 会话文字体积：不算图片数据。图片字节多、Token 少，混在一起会把会话长度估错。 */
export function textBytes(payload: unknown): number {
  return Buffer.byteLength(JSON.stringify(payload, (k, v: unknown) => typeof v === 'string' && v.length > 1024 && (v.startsWith('data:image/') || k === 'result' || k === 'data') ? '' : v))
}
