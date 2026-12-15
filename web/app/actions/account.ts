'use server'
/**
 * 老站迁来、只有占位邮箱的用户补填真实邮箱。
 * 只允许占位邮箱的账号改(正常账号的邮箱就是登录名,不在这里改);要输入当前密码确认。
 * 补填后可以用邮箱或原用户名登录。
 */
import { revalidatePath } from 'next/cache'
import { and, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { getCurrentUser, verifyPassword } from '@/lib/auth'
import { isPlaceholderEmail } from '@/lib/auth/identity'
import { checkRate } from '@/lib/rate-limit'
import { logger } from '@/lib/logger'

export type BindEmailState = { ok?: boolean; error?: string } | undefined

const Input = z.object({
  email: z.email({ error: '请填写有效的邮箱地址。' }).trim().toLowerCase().max(254),
  password: z.string().min(1, { error: '请输入当前密码。' }).max(200),
})

export async function bindEmail(_prev: BindEmailState, formData: FormData): Promise<BindEmailState> {
  const me = await getCurrentUser()
  if (!me) return { error: '请先登录。' }
  if (!isPlaceholderEmail(me.email)) return { error: '你的账号已经有邮箱了。' }
  const parsed = Input.safeParse({ email: formData.get('email'), password: formData.get('password') })
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? '输入有误。' }
  const { email, password } = parsed.data
  if (isPlaceholderEmail(email)) return { error: '请填写有效的邮箱地址。' }

  const gate = await checkRate(`bind-email:${me.id}`, 5, 60 * 60).catch(() => null)
  if (!gate) return { error: '服务暂不可用，请稍后重试。' }
  if (!gate.ok) return { error: '尝试次数过多，请稍后再试。' }
  if (!(await verifyPassword(password, me.passwordHash))) return { error: '当前密码不正确。' }

  try {
    const [taken] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, email), ne(users.id, me.id))).limit(1)
    if (taken) return { error: '这个邮箱已被其它账号使用。' }
    await db.update(users).set({ email, updatedAt: new Date() }).where(and(eq(users.id, me.id), eq(users.email, me.email)))
  } catch (e) {
    // 并发下唯一索引兜底
    logger.error('补填邮箱失败', { userId: me.id, detail: e instanceof Error ? e.message : String(e) })
    return { error: '保存失败，这个邮箱可能已被使用。' }
  }
  logger.info('老用户补填邮箱', { userId: me.id })
  revalidatePath('/dashboard', 'layout')
  return { ok: true }
}
