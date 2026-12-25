import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { displayName } from '@/lib/auth/identity'
import { formatMemberNo } from '@/lib/auth/member-no'
import { site } from '@/lib/site'

export const metadata = { title: `忘记密码 — ${site.name}` }

/** 网站还不能发邮件，先由客服核对身份后在后台生成临时密码（components/ops/reset-password.tsx）。 */
const STEPS = [
  '用注册邮箱发邮件给客服，写明登录账号，以及最近一次充值的时间和金额。',
  '客服核对你的身份，发给你一个临时密码。',
  '用临时密码登录，再到「个人中心」改成自己的密码。',
]

export default async function ForgotPassword() {
  const user = await getCurrentUser()
  const body = [
    `登录账号：${user ? displayName(user) : ''}`,
    `会员编号（不记得可不填）：${user?.memberNo ? formatMemberNo(user.memberNo) : ''}`,
    '最近一次充值的时间和金额：',
  ].join('\r\n')
  return (
    <>
      <h1 className="text-[26px] font-semibold tracking-tight">忘记密码</h1>
      <p className="mt-2 mb-7 text-[15px] leading-6 text-[var(--muted)]">请联系客服找回，按下面三步操作。</p>
      <ol className="space-y-4 text-[15px] leading-6">
        {STEPS.map((s, i) => (
          <li key={s} className="flex gap-3">
            <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/10 text-sm font-semibold text-[var(--accent)]">{i + 1}</span>
            {s}
          </li>
        ))}
      </ol>
      <a
        href={`mailto:${site.supportEmail}?subject=${encodeURIComponent('找回密码')}&body=${encodeURIComponent(body)}`}
        className="mt-7 block w-full rounded-lg bg-[var(--accent)] px-4 py-3 text-center text-[15px] font-medium text-white"
      >
        发邮件给客服
      </a>
      <p className="mt-4 text-center text-sm leading-6 text-[var(--muted)]">
        <span className="select-all">{site.supportEmail}</span>
        <br />
        邮件里不要写密码或 API 密钥
      </p>
      <p className="mt-6 border-t border-[var(--border)] pt-5 text-sm leading-6 text-[var(--muted)]">
        老站用户没有填过邮箱？用任意邮箱发送，写明你的用户名。
      </p>
      <p className="mt-4 text-[15px]">
        <Link href={user ? '/dashboard/account' : '/login'} className="font-medium text-[var(--accent)] hover:underline hover:underline-offset-4">
          ← {user ? '返回个人中心' : '返回登录'}
        </Link>
      </p>
    </>
  )
}
