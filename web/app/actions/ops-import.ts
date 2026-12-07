'use server'
/**
 * 表格批量导入模型价格(运营后台专用)。两步:
 *   1. previewImport  上传 → 读表 → 和库比对 → 返回预览,不写库
 *   2. confirmImport  同一个文件再传一次 + 预览时的指纹 → 重算,指纹一致才写库
 * 第二步重算而不是信任浏览器传回来的预览,是因为浏览器里的东西可以被改。
 *
 * 限流:这里只有管理员能进,且不调按量计费的外部服务,故不另加限流;
 *       文件大小卡在 1MB,防止误传大文件把服务器拖慢。
 */
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { models, productGroupSettings } from '@/lib/db/schema-models'
import { hasOpsAccess } from '@/lib/auth/ops'
import { invalidateModelCache } from '@/lib/pricing/registry'
import { listChannels, CHANNEL_STATUS } from '@/lib/newapi/channels'
import { parsePriceWorkbook } from '@/lib/pricing/xlsx-import/parse'
import { buildPreview, type Preview } from '@/lib/pricing/xlsx-import/diff'
import { applyImport } from '@/lib/pricing/xlsx-import/apply'
import { logger } from '@/lib/logger'

const MAX_BYTES = 1024 * 1024
const CHANNEL_TIMEOUT_MS = 8_000

export type PreviewState =
  | { ok: true; preview: Preview; channelError?: string; parseErrors: string[] }
  | { ok: false; message: string; parseErrors?: string[] }
export type ConfirmState = { ok: boolean; message: string }

/** new-api 所有已启用渠道里的模型名。连不上返回 null(预览显示「无法检查」) */
async function channelModels(): Promise<{ set: Set<string> | null; error?: string }> {
  try {
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('超时')), CHANNEL_TIMEOUT_MS))
    const list = await Promise.race([listChannels(), timeout])
    const set = new Set<string>()
    for (const ch of list) {
      if (ch.status !== CHANNEL_STATUS.enabled) continue
      for (const m of (ch.models ?? '').split(',')) if (m.trim()) set.add(m.trim())
    }
    return { set }
  } catch (e) {
    logger.warn('导入预览:读取 new-api 渠道失败', { detail: e instanceof Error ? e.message : String(e) })
    return { set: null, error: '连不上 new-api,渠道检查跳过(不影响导入)' }
  }
}

async function readUpload(formData: FormData): Promise<Buffer | string> {
  const f = formData.get('file')
  if (!(f instanceof File) || f.size === 0) return '请先选择一个 .xlsx 文件'
  if (f.size > MAX_BYTES) return '文件超过 1MB,价格表不应该这么大,请检查是不是传错了'
  if (!f.name.toLowerCase().endsWith('.xlsx')) return '只支持 .xlsx 格式'
  return Buffer.from(await f.arrayBuffer())
}

async function compute(formData: FormData): Promise<PreviewState> {
  const buf = await readUpload(formData)
  if (typeof buf === 'string') return { ok: false, message: buf }
  const parsed = await parsePriceWorkbook(buf)
  if (parsed.rows.length === 0) return { ok: false, message: '表格里没有可导入的模型', parseErrors: parsed.errors }

  const [dbRows, groups, ch] = await Promise.all([
    db.select().from(models),
    db.select({ id: productGroupSettings.groupId }).from(productGroupSettings),
    channelModels(),
  ])
  const preview = buildPreview(parsed.rows, dbRows, new Set(groups.map((g) => g.id)), ch.set)
  return { ok: true, preview, channelError: ch.error, parseErrors: parsed.errors }
}

export async function previewImport(formData: FormData): Promise<PreviewState> {
  if (!(await hasOpsAccess())) return { ok: false, message: '未授权' }
  try {
    return await compute(formData)
  } catch (e) {
    logger.error('导入预览失败', { detail: e instanceof Error ? e.message : String(e) })
    return { ok: false, message: '预览失败,请稍后再试' }
  }
}

export async function confirmImport(formData: FormData): Promise<ConfirmState> {
  if (!(await hasOpsAccess())) return { ok: false, message: '未授权' }
  const expected = String(formData.get('fingerprint') ?? '')
  try {
    const r = await compute(formData)
    if (!r.ok) return { ok: false, message: r.message }
    if (r.preview.fingerprint !== expected) {
      return { ok: false, message: '表格或数据库在预览之后变过了,请重新预览再确认' }
    }
    const res = await applyImport(r.preview.items)
    invalidateModelCache()
    revalidatePath('/ops-2f8a', 'layout')
    revalidatePath('/pricing')
    logger.info('表格导入完成', { ...res, fingerprint: expected })
    return { ok: true, message: `已写入:新增 ${res.inserted} 个,改价 ${res.updated} 个` }
  } catch (e) {
    logger.error('表格导入写库失败', { detail: e instanceof Error ? e.message : String(e) })
    return { ok: false, message: '写入失败,数据库没有任何改动,请稍后再试' }
  }
}
