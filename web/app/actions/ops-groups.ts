'use server'
/**
 * 产品分组的增删改 —— 新建一条就是新开一条产品线。
 *
 * 安全与数据完整性约定:
 *   - 仅管理员
 *   - groupId 建后不可改:已经发出去的 API key 绑着它,改了那些 key 就废了
 *   - 删除前必须确认没有模型、没有 key 还挂在上面,否则会留下孤儿数据
 *   - 保存资料不改分组的上线状态
 */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { hasOpsAccess } from '@/lib/auth/ops'
import { invalidateGroupCache } from '@/lib/pricing/groups'
import { saveGroupSettings, deleteGroupSettings } from '@/lib/pricing/group-store'
import { invalidateModelCache } from '@/lib/pricing/registry'
import { invalidateSecretCache } from '@/lib/secrets/store'
import { isValidUpstreamId } from '@/lib/upstreams'
import { defaultSlotForGroup } from '@/lib/secrets/slots'
import { logger } from '@/lib/logger'

export type GroupState = { ok: boolean; message: string } | undefined

/** 标识只允许小写字母数字和连字符 —— 它要用来拼环境变量名和 URL */
const ID_RE = /^[a-z][a-z0-9-]{1,30}$/

const Schema = z.object({
  groupId: z.string().regex(ID_RE, { error: '标识只能用小写字母、数字、连字符,且以字母开头' }),
  displayName: z.string().trim().min(1, { error: '显示名不能为空' }).max(40),
  blurb: z.string().trim().max(200),
  protocol: z.enum(['anthropic', 'openai']),
  upstreamId: z.string().trim().max(32),
  secretSlot: z.string().trim().max(64),
  sortOrder: z.coerce.number().min(0).max(9999),
})

/** 业务错误是中文提示，直接显示；数据库等内部错误只记日志。 */
function failed(e: unknown, fallback: string): GroupState {
  const m = e instanceof Error ? e.message : ''
  if (/^[\u4e00-\u9fa5]/.test(m)) return { ok: false, message: m }
  logger.error('产品分组操作失败', { detail: m.slice(0, 200) })
  return { ok: false, message: fallback }
}

function refresh() {
  invalidateGroupCache()
  invalidateModelCache()
  invalidateSecretCache()   // 槽位名单是从分组推出来的,也要清
  for (const p of ['/ops-2f8a/groups', '/ops-2f8a/pricing', '/ops-2f8a/credentials', '/pricing', '/dashboard/keys']) {
    revalidatePath(p)
  }
}

export async function saveGroup(_prev: GroupState, form: FormData): Promise<GroupState> {
  if (!(await hasOpsAccess())) return { ok: false, message: '需要管理员权限' }

  const parsed = Schema.safeParse({
    groupId: (form.get('groupId') ?? '').toString().trim().toLowerCase(),
    displayName: form.get('displayName'),
    blurb: form.get('blurb') ?? '',
    protocol: form.get('protocol'),
    upstreamId: (form.get('upstreamId') ?? '').toString().trim(),
    secretSlot: (form.get('secretSlot') ?? '').toString().trim(),
    sortOrder: form.get('sortOrder') ?? 0,
  })
  if (!parsed.success) return { ok: false, message: z.prettifyError(parsed.error).slice(0, 160) }

  const d = parsed.data
  if (d.groupId === 'unassigned') return { ok: false, message: 'unassigned 为保留分组' }
  // 没填就按分组标识自动起名,省得用户还要想一个
  const secretSlot = d.secretSlot || defaultSlotForGroup(d.groupId)

  // 挂了上游就必须是真实存在的 —— 指向不存在的上游会让网关找不到地址
  if (d.upstreamId && !(await isValidUpstreamId(d.upstreamId))) {
    return { ok: false, message: `上游「${d.upstreamId}」不存在` }
  }

  let saved: { created: boolean; status: string }
  try {
    saved = await saveGroupSettings({ groupId: d.groupId, displayName: d.displayName, blurb: d.blurb, protocol: d.protocol, upstreamId: d.upstreamId, secretSlot, sortOrder: d.sortOrder })
  } catch (e) { return failed(e, '保存失败，请稍后再试') }

  refresh()
  logger.info(saved.created ? '新建分组' : '分组已更新', { groupId: d.groupId, status: saved.status })
  return {
    ok: true,
    message: !saved.created
      ? saved.status === 'live' ? '已保存，分组仍在售。' : '已保存，分组仍待验证。'
      : `分组「${d.displayName}」已创建。接下来去密钥配置页填 ${secretSlot},再去模型目录给它加模型。`,
  }
}

/**
 * 删除分组。**先查有没有东西还挂在上面** ——
 * 直接删会留下指向不存在分组的模型和 key,那些 key 会在网关处永远 403,
 * 而且用户看不懂为什么。
 */
export async function deleteGroup(_prev: GroupState, form: FormData): Promise<GroupState> {
  if (!(await hasOpsAccess())) return { ok: false, message: '需要管理员权限' }
  const groupId = (form.get('groupId') ?? '').toString().trim()
  if (!groupId) return { ok: false, message: '参数无效' }

  try { await deleteGroupSettings(groupId) } catch (e) { return failed(e, '删除失败，请稍后再试') }
  refresh()
  logger.info('分组已删除', { groupId })
  return { ok: true, message: `分组「${groupId}」已删除。` }
}
