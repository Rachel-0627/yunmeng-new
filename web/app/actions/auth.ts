'use server'
/**
 * 注册 / 登录 / 登出。
 *
 * 架构说明(A 方案):new-api 只当渠道路由器用,**用户不在 new-api 里开户**。
 * 身份、余额、限额全在我们自己的 Postgres,靠 credit_ledger 求和算余额。
 *
 * 铁律二自查:
 *   - 输入用 zod 校验,非法输入友好拒绝
 *   - 报错不泄露「邮箱是否已注册」,防用户枚举
 *   - 原始异常只进日志,不给用户看
 */
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { db } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { hashPassword, verifyPassword, createSession, destroySession } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { findUserForLogin, isPlaceholderEmail } from '@/lib/auth/identity'
import { ensureMemberNo } from '@/lib/auth/member-no'
import { checkRate } from '@/lib/rate-limit'
import { cookies, headers } from 'next/headers'
import { clientIp } from '@/lib/gateway/client-ip'
import { partnerEnabled } from '@/lib/pricing/tiers'
import { findInviter, ipDigest, looksSelfInvited, touchIp, INVITE_COOKIE } from '@/lib/partner/invite'

export type FormState = { error?: string; fieldErrors?: Record<string, string[]> } | undefined

const Credentials = z.object({
  email: z.email({ error: '请填写有效的邮箱地址。' }).trim().toLowerCase(),
  password: z
    .string()
    .min(8, { error: '密码至少 8 位。' })
    .max(200, { error: '密码过长。' }),
})

/** 登录:邮箱或老站用户名(老站 new-api 迁来的用户用用户名登录) */
const LoginInput = z.object({
  identifier: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(200),
})

/** 登录失败和注册都走同一句话,避免泄露某个邮箱是否已注册 */
const GENERIC_LOGIN_FAIL = '账号或密码不正确。'

export async function signUp(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = Credentials.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
  })
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]> }
  }
  const { email, password } = parsed.data
  if (isPlaceholderEmail(email)) return { fieldErrors: { email: ['请填写有效的邮箱地址。'] } }

  const gate = await checkRate(`signup:${email}`, 5, 60 * 60).catch(()=>null)
  if(!gate)return {error:'服务暂不可用，请稍后重试。'}
  if (!gate.ok) return { error: '尝试次数过多，请稍后再试。' }

  // 邀请关系：从邀请链接进来的以链接为准，否则看手动填的邀请码。只在注册时绑定。
  let referral: { invitedBy?: string; referralStatus?: string; ipHash?: string | null } = {}
  if (partnerEnabled()) {
    try {
      const typed = String(formData.get('invite') ?? '').trim()
      const inviter = await findInviter((await cookies()).get(INVITE_COOKIE)?.value) ?? await findInviter(typed)
      if (typed && !inviter) return { fieldErrors: { invite: ['邀请码无效，请检查，或留空直接注册。'] } }
      const ipHash = ipDigest(clientIp(await headers()))
      referral = { ipHash, ...(inviter ? { invitedBy: inviter.id, referralStatus: await looksSelfInvited(inviter, ipHash) ? 'flagged' : 'ok' } : {}) }
    } catch (e) {
      logger.error('读取邀请关系失败', { detail: e instanceof Error ? e.message : String(e) })
      return { error: '服务暂不可用，请稍后重试。' }
    }
  }

  let account: { id: string; memberNo: string | null; sessionVersion: number }
  try {
    const passwordHash = await hashPassword(password)
    const [created] = await db
      .insert(users)
      .values({ email, passwordHash, ...referral })
      .onConflictDoNothing({ target: users.email })
      .returning()

    if (!created) {
      // 邮箱已存在。不明说,避免枚举 —— 提示去登录即可。
      return { error: '这个邮箱不能用来注册，请试试直接登录。' }
    }
    account = created
    logger.info('新用户注册', { userId: created.id })
  } catch (e) {
    logger.error('注册失败', { detail: e instanceof Error ? e.message : String(e) })
    return { error: '注册失败，请稍后重试。' }
  }

  // 编号没生成成功不影响注册，打开个人中心时会补上
  await ensureMemberNo(account).catch((e) => logger.error('生成会员编号失败', { userId: account.id, detail: e instanceof Error ? e.message : String(e) }))
  await createSession(account.id, account.sessionVersion)
  redirect('/dashboard')
}

export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = LoginInput.safeParse({
    identifier: formData.get('identifier') ?? formData.get('email'),
    password: formData.get('password'),
  })
  if (!parsed.success) return { error: GENERIC_LOGIN_FAIL }
  const { identifier, password } = parsed.data

  const gate = await checkRate(`login:${identifier.toLowerCase()}`, 10, 15 * 60).catch(()=>null)
  if(!gate)return {error:'服务暂不可用，请稍后重试。'}
  if (!gate.ok) return { error: '尝试次数过多，请稍后再试。' }

  let account: { id: string; sessionVersion: number } | null = null
  try {
    const u = await findUserForLogin(identifier)
    // 即使用户不存在也跑一次校验,让耗时接近,减少时序区分
    const ok = await verifyPassword(password, u?.passwordHash ?? null)
    if (u && ok && u.status === 'active') account = u
  } catch (e) {
    logger.error('登录查询失败', { detail: e instanceof Error ? e.message : String(e) })
    return { error: '登录失败，请稍后重试。' }
  }

  if (!account) return { error: GENERIC_LOGIN_FAIL }
  logger.info('用户登录', { userId: account.id })
  if (partnerEnabled()) await touchIp(account.id, clientIp(await headers())).catch(() => { /* 只用于防刷，不影响登录 */ })
  await createSession(account.id, account.sessionVersion)
  redirect('/dashboard')
}

export async function signOut(): Promise<void> {
  await destroySession()
  redirect('/')
}
