/**
 * 读价格表 xlsx → 一行一个模型的人民币售价。
 *
 * 表格格式(以《云梦API模型价格表.xlsx》为准):
 *   表头一行:模型 | 输入 | 输出 | 缓存读取 | 缓存写入   (单位 ¥ / 百万 tokens)
 *   表头下面:只有第一格有字的行 = 段落标题(Anthropic Claude / OpenAI GPT / ...)
 *             其余行 = 模型 + 四个价格
 *   遇到第一个空行就结束 —— 后面是生图/生视频或说明,这一版不导入。
 *
 * 不收费的格子可以写「—」「-」「无」或留空,都当 0 元。
 * 这个文件只读表、不碰数据库,方便单独用脚本校验。
 */
import readXlsxFile from 'read-excel-file/node'
import type { TokenPrices } from '../types'

export type SheetRow = {
  /** 表格里的行号(从 1 起),报错时告诉人是第几行 */
  line: number
  modelId: string
  /** 所在段落标题,如「Anthropic Claude」,用来推断产品分组 */
  section: string
  prices: TokenPrices
}

export type ParseResult = { rows: SheetRow[]; errors: string[] }

const HEADER = ['模型', '输入', '输出', '缓存读取', '缓存写入']
const FREE_MARKS = new Set(['', '—', '–', '-', '无', '/'])
/** 单价上限:超过这个数基本是把「每千」「每张」填错了表,宁可拦下 */
const MAX_PRICE = 10_000
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/\-]{0,99}$/

type Cell = string | number | boolean | Date | null | undefined
const text = (c: Cell) => (c == null ? '' : String(c).trim())
const isHeader = (row: Cell[]) => HEADER.every((h, i) => text(row[i]) === h)
const isBlank = (row: Cell[]) => row.every((c) => text(c) === '')

/** 一个价格格子 → 数字。非法返回 null。保留 4 位小数,去掉 8.800000000000001 这种浮点尾巴 */
function price(c: Cell): number | null {
  const s = text(c)
  if (FREE_MARKS.has(s)) return 0
  const n = typeof c === 'number' ? c : Number(s.replace(/[¥,，\s]/g, ''))
  if (!Number.isFinite(n) || n < 0 || n > MAX_PRICE) return null
  return Math.round(n * 10_000) / 10_000
}

/** 从一张表的二维数据里读出文本模型段 */
export function parseSheetData(data: Cell[][]): ParseResult {
  const rows: SheetRow[] = []
  const errors: string[] = []
  const start = data.findIndex(isHeader)
  if (start < 0) return { rows, errors: [`没找到表头「${HEADER.join(' | ')}」`] }

  const seen = new Set<string>()
  let section = ''
  for (let i = start + 1; i < data.length; i++) {
    const row = data[i] ?? []
    const line = i + 1
    if (isBlank(row)) {
      if (rows.length > 0) break // 文本模型段到此结束
      continue
    }
    const first = text(row[0])
    const rest = row.slice(1, 5).map(text)
    if (rest.every((s) => s === '')) {
      section = first // 段落标题行
      continue
    }
    if (!MODEL_ID_RE.test(first)) {
      errors.push(`第 ${line} 行:模型名「${first.slice(0, 40)}」格式不对(只能有字母、数字和 . _ - : /)`)
      continue
    }
    if (seen.has(first)) {
      errors.push(`第 ${line} 行:模型 ${first} 在表里出现了两次`)
      continue
    }
    const [input, output, cacheRead, cacheWrite] = row.slice(1, 5).map(price)
    if (input == null || output == null || cacheRead == null || cacheWrite == null) {
      errors.push(`第 ${line} 行:${first} 的价格不是有效数字(要在 0 到 ${MAX_PRICE} 之间)`)
      continue
    }
    if (input === 0 && output === 0) {
      errors.push(`第 ${line} 行:${first} 的输入和输出都是 0,像是漏填了`)
      continue
    }
    seen.add(first)
    rows.push({ line, modelId: first, section, prices: { input, output, cacheRead, cacheWrite } })
  }
  if (rows.length === 0 && errors.length === 0) errors.push('表头下面没有读到任何模型')
  return { rows, errors }
}

/** 读整个文件:找到第一张带表头的工作表 */
export async function parsePriceWorkbook(buf: Buffer): Promise<ParseResult> {
  let sheets: { sheet: string; data: Cell[][] }[]
  try {
    sheets = (await readXlsxFile(buf)) as { sheet: string; data: Cell[][] }[]
  } catch {
    return { rows: [], errors: ['文件打不开,请确认是 .xlsx 格式(不是 .xls 或 .csv)'] }
  }
  const hit = sheets.find((s) => s.data.some(isHeader))
  if (!hit) return { rows: [], errors: [`所有工作表里都没找到表头「${HEADER.join(' | ')}」`] }
  return parseSheetData(hit.data)
}
