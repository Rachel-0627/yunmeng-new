/**
 * 生图按分辨率计价（1K / 2K / 4K，纯函数）。
 *
 * 只在模型价目表的规格全部是 1K / 2K / 4K 时生效；其它模型照旧。
 *   - 没写 size 或写 auto：按 1K 出图和收费；
 *   - size 写 1K / 2K / 4K：换成对应的方图像素；写 宽x高：按总像素归档；
 *   - 超出 4K、格式不对、该模型没有定价的档位：直接拒绝，不扣费。
 * 结算时再看图片文件的真实像素：达不到下单的档位，就按实际那一档收，绝不高于下单价。
 */
export const RESOLUTIONS = ['1K', '2K', '4K'] as const
export type Resolution = typeof RESOLUTIONS[number]
const MAX_PIXELS: Record<Resolution, number> = { '1K': 2_097_152, '2K': 4_194_304, '4K': 8_294_400 }
const SQUARE: Record<Resolution, string> = { '1K': '1024x1024', '2K': '2048x2048', '4K': '2880x2880' }
const isResolution = (v: string): v is Resolution => (RESOLUTIONS as readonly string[]).includes(v)

export function pricedByResolution(prices: Record<string, string>): boolean {
  const keys = Object.keys(prices)
  return keys.length > 0 && keys.every(isResolution)
}
/** 总像素归档；超出 4K 上限返回 null。 */
export function resolutionOf(width: number, height: number): Resolution | null {
  const pixels = width * height
  return RESOLUTIONS.find(r => pixels <= MAX_PIXELS[r]) ?? null
}
/** 返回要收费的档位和发给上游的像素尺寸；不支持时返回说明文字。 */
export function resolveSize(prices: Record<string, string>, size: unknown): { variant: Resolution; size: string } | { error: string } {
  const offered = RESOLUTIONS.filter(r => prices[r] !== undefined).join('、')
  const raw = typeof size === 'string' ? size.trim() : ''
  let variant: Resolution | null, exact: string
  if (!raw || raw.toLowerCase() === 'auto') { variant = '1K'; exact = SQUARE['1K'] }
  else if (isResolution(raw.toUpperCase())) { variant = raw.toUpperCase() as Resolution; exact = SQUARE[variant] }
  else {
    const m = /^([1-9]\d{1,4})\s*[x×*]\s*([1-9]\d{1,4})$/i.exec(raw)
    if (!m) return { error: 'size 无效，请写 ' + offered + '，或像 1024x1024 这样的宽x高' }
    variant = resolutionOf(Number(m[1]), Number(m[2])); exact = Number(m[1]) + 'x' + Number(m[2])
    if (!variant) return { error: 'size 超出 4K 上限（方图最大 2880x2880，横图最大 3840x2160）' }
  }
  if (prices[variant] === undefined) return { error: '该模型不支持 ' + variant + '，可选：' + offered }
  return { variant, size: exact }
}
/** 实际该收的档位：真实像素低于下单档位时降档；读不出像素或没有更低档的价格时按下单档位。 */
export function billedResolution(prices: Record<string, string>, ordered: Resolution, actual: { width: number; height: number } | null): Resolution {
  const got = actual && resolutionOf(actual.width, actual.height)
  return got && RESOLUTIONS.indexOf(got) < RESOLUTIONS.indexOf(ordered) && prices[got] !== undefined ? got : ordered
}

/** 从图片文件开头读真实宽高（PNG / JPEG / WebP / GIF）；认不出返回 null。 */
export function imageDimensions(b: Buffer): { width: number; height: number } | null {
  const ok = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null)
  try {
    if (b.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n') return ok(b.readUInt32BE(16), b.readUInt32BE(20))
    if (b.toString('latin1', 0, 4) === 'GIF8') return ok(b.readUInt16LE(6), b.readUInt16LE(8))
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
      const kind = b.toString('latin1', 12, 16)
      if (kind === 'VP8X') return ok(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3))
      if (kind === 'VP8 ') return ok(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff)
      if (kind === 'VP8L') { const v = b.readUInt32LE(21); return ok(1 + (v & 0x3fff), 1 + ((v >>> 14) & 0x3fff)) }
      return null
    }
    if (b[0] === 0xff && b[1] === 0xd8) {
      for (let i = 2; i + 9 < b.length;) {
        if (b[i] !== 0xff) return null
        const marker = b[i + 1]
        if (marker === 0xff) { i++; continue }
        // SOF0–SOF15 存宽高；C4 / C8 / CC 是别的段
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return ok(b.readUInt16BE(i + 7), b.readUInt16BE(i + 5))
        i += 2 + b.readUInt16BE(i + 2)
      }
    }
  } catch { /* 文件头不完整 */ }
  return null
}
