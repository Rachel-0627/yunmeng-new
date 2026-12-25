'use client'
/** 个人中心「账号与安全」：登录邮箱、登录密码、登录设备。表单点开才显示。 */
import { useActionState, useState } from 'react'
import { signOutOthers, type PasswordState } from '@/app/actions/password'
import { BindEmail } from './bind-email'
import { ChangePassword } from './change-password'

const button = 'shrink-0 whitespace-nowrap rounded-lg border border-[var(--border)] px-4 py-2 text-[15px] font-medium hover:border-[var(--accent)] disabled:opacity-60'

function Row({ title, desc, action, children }: { title: string; desc: React.ReactNode; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="px-5 py-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-[15px] font-medium">{title}</h3>
          <div className="mt-1 break-words text-sm text-[var(--muted)]">{desc}</div>
        </div>
        {action}
      </div>
      {children}
    </div>
  )
}

export function AccountSecurity({ email, username, hasPassword }: { email: string | null; username: string | null; hasPassword: boolean }) {
  const [open, setOpen] = useState<'email' | 'password' | null>(null)
  const [others, signOut, pending] = useActionState<PasswordState>(signOutOthers, undefined)
  const toggle = (k: 'email' | 'password', text: string) => (
    <button type="button" aria-expanded={open === k} onClick={() => setOpen(open === k ? null : k)} className={button}>{open === k ? '收起' : text}</button>
  )
  return (
    <div className="mt-5 divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--bg)]">
      {email
        ? <Row title="登录邮箱" desc={<>{email}{username && <>，也可以用用户名 {username} 登录</>}。需要更换请联系客服。</>} />
        : <Row title="登录邮箱" desc="还没有填写。填写后可以用邮箱登录，忘记密码时也方便找回。" action={hasPassword && toggle('email', '填写邮箱')}>
            {open === 'email' && <BindEmail />}
          </Row>}
      {hasPassword && (
        <Row title="登录密码" desc="用客服给的临时密码登录后，请在这里改成自己的密码。" action={toggle('password', '修改密码')}>
          {open === 'password' && <ChangePassword />}
        </Row>
      )}
      <Row title="登录设备" desc="在别的电脑登录过又忘了退出，可以在这里一次退出。" action={<form action={signOut}><button disabled={pending} className={button}>{pending ? '处理中…' : '退出其他设备'}</button></form>}>
        {others && <p role="status" className={`mt-3 text-sm ${others.ok ? 'text-[var(--accent)]' : 'text-red-500'}`}>{others.ok ? '其他设备已全部退出，这台设备不受影响。' : others.error}</p>}
      </Row>
    </div>
  )
}
