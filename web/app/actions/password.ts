'use server'
/**
 * 密码相关：
 *   changePassword —— 用户自己改密码（要输入当前密码）。
 *   resetUserPassword —— 运营后台给用户生成临时密码（老站迁来的用户大多没有邮箱，先靠人工找回）。
 * 临时密码只在本次返回里显示一次，日志里不记录密码本身。
 */
import { randomInt } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { getCurrentUser, hashPassword, verifyPassword } from '@/lib/auth'
import { hasOpsAccess } from '@/lib/auth/ops'
import { displayName } from '@/lib/auth/identity'
import { checkRate } from '@/lib/rate-limit'
import { logger } from '@/lib/logger'

export type PasswordState = { ok?: boolean; error?: string; tempPassword?: string; message?: string } | undefined

const NewPassword = z.string().min(8, { error: '新密码至少 8 位。' }).max(200, { error: '密码过长。' })
const ChangeInput = z.object({ current: z.string().min(1, { error: '请输入当前密码。' }).max(200), next: NewPassword, confirm: z.string() })
  .refine(v => v.next === v.confirm, { error: '两次输入的新密码不一致。' })

export async function changePassword(_prev: PasswordState, formData: FormData): Promise<PasswordState> {
  const me = await getCurrentUser()
  if (!me) return { error: '请先登录。' }
  const parsed = ChangeInput.safeParse({ current: formData.get('current'), next: formData.get('next'), confirm: formData.get('confirm') })
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? '输入有误。' }
  const gate = await checkRate(`change-password:${me.id}`, 5, 60 * 60).catch(() => null)
  if (!gate) return { error: '服务暂不可用，请稍后重试。' }
  if (!gate.ok) return { error: '尝试次数过多，请稍后再试。' }
  if (!(await verifyPassword(parsed.data.current, me.passwordHash))) return { error: '当前密码不正确。' }
  try {
    await db.update(users).set({ passwordHash: await hashPassword(parsed.data.next), updatedAt: new Date() }).where(eq(users.id, me.id))
  } catch (e) {
    logger.error('修改密码失败', { userId: me.id, detail: e instanceof Error ? e.message.slice(0, 160) : 'unknown' })
    return { error: '保存失败，请稍后重试。' }
  }
  logger.info('用户修改密码', { userId: me.id })
  return { ok: true }
}

/** 易读的临时密码：去掉 0/O/1/l/I 这类容易看错的字符，12 位。 */
function tempPassword(): string {
  const A = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let s = ''
  for (let i = 0; i < 12; i++) s += A[randomInt(A.length)]
  return s
}

export async function resetUserPassword(_prev: PasswordState, formData: FormData): Promise<PasswordState> {
  if (!(await hasOpsAccess())) return { error: '未授权' }
  const userId = z.uuid().safeParse(formData.get('userId'))
  if (!userId.success) return { error: '参数无效' }
  const me = await getCurrentUser()
  if (me?.id === userId.data) return { error: '自己的密码请在用户中心修改。' }
  const [target] = await db.select().from(users).where(eq(users.id, userId.data)).limit(1)
  if (!target) return { error: '用户不存在' }
  const plain = tempPassword()
  try {
    await db.update(users).set({ passwordHash: await hashPassword(plain), updatedAt: new Date() }).where(eq(users.id, target.id))
  } catch (e) {
    logger.error('重置密码失败', { targetUserId: target.id, detail: e instanceof Error ? e.message.slice(0, 160) : 'unknown' })
    return { error: '重置失败，请稍后重试。' }
  }
  logger.info('后台重置用户密码', { targetUserId: target.id, by: me?.id ?? '?' })
  return { ok: true, tempPassword: plain, message: `已为 ${displayName(target)} 生成临时密码` }
}
