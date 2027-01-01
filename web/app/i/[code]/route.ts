/** 邀请链接 /i/<邀请码>：记住邀请人 30 天，再打开官网首页。无效的码直接进首页。 */
import { cookies } from 'next/headers'
import { findInviter, normalizeInvite, INVITE_COOKIE, INVITE_COOKIE_DAYS } from '@/lib/partner/invite'
export const dynamic = 'force-dynamic'
export async function GET(_req: Request, ctx: { params: Promise<{ code: string }> }) {
  const code = normalizeInvite((await ctx.params).code)
  if (code && await findInviter(code).catch(() => null)) {
    (await cookies()).set(INVITE_COOKIE, code, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: INVITE_COOKIE_DAYS * 86400, path: '/' })
  }
  // 相对地址：容器在反向代理后面，req.url 里不是对外域名
  return new Response(null, { status: 307, headers: { Location: '/', 'Cache-Control': 'no-store' } })
}
