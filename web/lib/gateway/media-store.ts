/**
 * 生成结果的本地存储：图片、视频、音频生成后立刻取回存到 YUNMENG_MEDIA_DIR，约 24 小时后自动删除，下载不再依赖上游。
 *
 * - 未设置 YUNMENG_MEDIA_DIR 时整体关闭，下载照旧实时向上游取。
 * - 边下边写磁盘，不把整个文件读进内存；写完才改名，读不到半截文件。
 * - 单文件大小、总占用、磁盘剩余空间都有上限；放不下就不存并记日志，不会删掉还没到期的文件。
 * - 类型按文件头判断，只认常见图片、视频和音频格式（不含 SVG），不信上游声明的类型。
 * 适用于单实例；文件名是哈希，看不出用户或上游信息。
 */
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, open, readdir, rename, rm, stat, statfs, utimes } from 'node:fs/promises'
import { join as joinPath } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { logger } from '../logger'

const MB = 1024 * 1024
/** 比链接的 24 小时多留 1 小时，保证链接有效期内文件一定还在。 */
export const MEDIA_KEEP_MS = 25 * 60 * 60 * 1000
const TEMP_KEEP_MS = 60 * 60 * 1000, RETRY_AFTER_MS = 10 * 60 * 1000, PRUNE_EVERY_MS = 30 * 60 * 1000
const LIMITS = { image: { bytes: 50 * MB, parallel: 4 }, video: { bytes: 500 * MB, parallel: 2 }, audio: { bytes: 100 * MB, parallel: 2 } }
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg' }
const FILE = /^([0-9a-f]{64})\.(png|jpg|webp|gif|mp4|webm|mp3|wav|ogg)$/

export type MediaKind = keyof typeof LIMITS
export type MediaFile = { path: string; size: number; type: string; ext: string }

/** 目录运行时才知道；注释让构建工具别因此把整个项目打包进去。 */
const join = (dir: string, name: string) => joinPath(/* turbopackIgnore: true */ dir, name)
const mediaDir = () => process.env.YUNMENG_MEDIA_DIR?.trim() || null
const envMb = (name: string, fallback: number) => { const v = Number(process.env[name]); return (Number.isFinite(v) && v > 0 ? v : fallback) * MB }
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
export const imageKey = (modelId: string, path: string) => hash('image\0' + modelId + '\0' + path)
export const videoKey = (requestId: string) => hash('video\0' + requestId)
export const audioKey = (requestId: string) => hash('audio\0' + requestId)

const inflight = new Map<string, Promise<boolean>>(), failedAt = new Map<string, number>()
const active = { image: 0, video: 0, audio: 0 }, waiting: Record<MediaKind, (() => void)[]> = { image: [], video: [], audio: [] }
let reserved = 0, prunedAt = 0, timer: NodeJS.Timeout | null = null

export async function openMedia(key: string): Promise<MediaFile | null> {
  const dir = mediaDir()
  if (!dir) return null
  for (const ext of Object.keys(TYPES)) {
    const path = join(dir, key + '.' + ext)
    try { const s = await stat(/* turbopackIgnore: true */ path); return Date.now() - s.mtimeMs > MEDIA_KEEP_MS ? null : { path, size: s.size, type: TYPES[ext], ext } } catch { /* 换下一种格式 */ }
  }
  return null
}

/** 删除到期文件和中断留下的临时文件；只碰本模块命名的文件。返回仍占用的字节数。 */
export async function pruneMedia(now = Date.now()): Promise<number> {
  const dir = mediaDir()
  if (!dir) return 0
  let used = 0
  for (const name of await readdir(/* turbopackIgnore: true */ dir)) {
    const temp = name.endsWith('.part')
    if (!temp && !FILE.test(name)) continue
    try {
      const path = join(dir, name), s = await stat(/* turbopackIgnore: true */ path)
      if (now - s.mtimeMs > (temp ? TEMP_KEEP_MS : MEDIA_KEEP_MS)) await rm(/* turbopackIgnore: true */ path, { force: true })
      else if (!temp) used += s.size
    } catch { /* 已被删除 */ }
  }
  prunedAt = now
  return used
}
/** 没有新图时也按时清理。 */
function schedulePrune() {
  timer ??= setInterval(() => { if (Date.now() - prunedAt >= PRUNE_EVERY_MS) pruneMedia().catch(() => logger.error('媒体文件清理失败')) }, PRUNE_EVERY_MS).unref()
}

async function sniff(path: string): Promise<string | null> {
  const f = await open(/* turbopackIgnore: true */ path, 'r')
  try {
    const b = Buffer.alloc(16); await f.read(b, 0, 16, 0)
    const text = (from: number, to: number) => b.toString('latin1', from, to)
    if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'png'
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
    if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp'
    if (text(0, 4) === 'GIF8') return 'gif'
    if (text(4, 8) === 'ftyp') return 'mp4'
    if (b.readUInt32BE(0) === 0x1a45dfa3) return 'webm'
    if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return 'wav'
    if (text(0, 4) === 'OggS') return 'ogg'
    if (text(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return 'mp3'
    return null
  } finally { await f.close() }
}

async function download(dir: string, key: string, kind: MediaKind, fetcher: () => Promise<Response>) {
  const max = LIMITS[kind].bytes, temp = join(dir, randomUUID() + '.part')
  try {
    const res = await fetcher()
    if (!res.ok || !res.body) { await res.body?.cancel(); throw new Error('取回状态 ' + res.status) }
    let bytes = 0
    await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), async function* (chunks: AsyncIterable<Uint8Array>) {
      for await (const c of chunks) { bytes += c.byteLength; if (bytes > max) throw new Error('文件超过大小上限'); yield c }
    }, createWriteStream(/* turbopackIgnore: true */ temp, { mode: 0o600 }))
    const ext = await sniff(temp)
    if (!ext || !TYPES[ext].startsWith(kind + '/')) throw new Error('文件格式无法识别')
    await rename(/* turbopackIgnore: true */ temp, join(dir, key + '.' + ext))
  } finally { await rm(/* turbopackIgnore: true */ temp, { force: true }) }
}

async function save(dir: string, key: string, kind: MediaKind, fetcher: () => Promise<Response>): Promise<boolean> {
  if (active[kind] >= LIMITS[kind].parallel) await new Promise<void>(r => waiting[kind].push(r)); else active[kind]++
  const max = LIMITS[kind].bytes
  let held = 0
  try {
    await mkdir(/* turbopackIgnore: true */ dir, { recursive: true, mode: 0o700 })
    const used = await pruneMedia(), disk = await statfs(/* turbopackIgnore: true */ dir)
    if (used + reserved + max > envMb('YUNMENG_MEDIA_MAX_MB', 5120)) throw new Error('存储已达总量上限')
    if (disk.bavail * disk.bsize - reserved - max < envMb('YUNMENG_MEDIA_MIN_FREE_MB', 2048)) throw new Error('磁盘剩余空间不足')
    reserved += held = max
    try { await download(dir, key, kind, fetcher) } catch { await new Promise(r => setTimeout(r, 1000)); await download(dir, key, kind, fetcher) }
    failedAt.delete(key)
    return true
  } catch (e) {
    logger.error('生成结果保存失败，下载改为实时向上游取', { kind, detail: e instanceof Error ? e.message.slice(0, 160) : 'unknown' })
    failedAt.set(key, Date.now())
    if (failedAt.size > 2000) failedAt.delete(failedAt.keys().next().value!)
    return false
  } finally {
    reserved -= held
    const next = waiting[kind].shift(); if (next) next(); else active[kind]--
  }
}

/** 取回并保存；已有则续期。从不抛错，失败返回 false。同一个文件不会同时下载两次，失败后 10 分钟内不再尝试。 */
export async function saveMedia(key: string, kind: MediaKind, fetcher: () => Promise<Response>): Promise<boolean> {
  const dir = mediaDir()
  if (!dir) return false
  schedulePrune()
  const running = inflight.get(key)
  if (running) return running
  const work = (async () => {
    const have = await openMedia(key)
    if (have) { const now = new Date(); await utimes(/* turbopackIgnore: true */ have.path, now, now).catch(() => {}); return true }
    if (Date.now() - (failedAt.get(key) ?? 0) < RETRY_AFTER_MS) return false
    return save(dir, key, kind, fetcher)
  })().finally(() => inflight.delete(key))
  inflight.set(key, work)
  return work
}
