import { site } from '@/lib/site'
import { PageHeader, card, panel, tableWrap, table, thead, th, td } from '@/components/dashboard/ui'
import { getCurrentUser } from '@/lib/auth'
import { listKeys } from '@/lib/db/queries/keys'
import { chooseKeyGroup, deleteKey, toggleKey } from '@/app/actions/keys'
import { getGroups, liveGroups } from '@/lib/pricing/groups'
import { CreateKey } from '@/components/dashboard/create-key'
import { AddToCcSwitch, CopyKey } from '@/components/dashboard/key-reuse'
import { RegenerateKey } from '@/components/dashboard/regenerate-key'
import { getBalanceMicroCny } from '@/lib/credits'
import { spendSinceMicroCny } from '@/lib/db/queries/usage'
import { LowBalance } from '@/components/dashboard/low-balance'

export const metadata = { title: `API 密钥 — ${site.name}` }

const fmtDate = (d: Date | null) =>
  d ? new Date(d).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', ...(new Date(d).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }) : '—'

export default async function Keys() {
  const user = await getCurrentUser()
  if (!user) return null
  const [keys, balance, spend7d] = await Promise.all([
    listKeys(user.id),
    getBalanceMicroCny(user.id),
    spendSinceMicroCny(user.id, 7),
  ])
  const allGroups = await getGroups()
  const open = process.env.YUNMENG_PUBLIC_GATEWAY === 'on'
  const live = open ? await liveGroups() : []
  const nameOf = (id: string) => allGroups.find((g) => g.id === id)?.displayName ?? id
  // 老站迁来的密钥分组是老站名字,不在当前可购买分组里:让用户自己选一个新分组再启用
  const needsGroup = (group: string) => !live.some((g) => g.id === group)
  const canUse = (k: { status: string; productGroup: string }) => open && k.status === 'active' && !needsGroup(k.productGroup)

  return (
    <>
      <PageHeader title="API 密钥" />

      {/* 建完 key 正要去调 API,这是最该提醒余额的时刻 */}
      <div className="mt-6">
        <LowBalance balanceMicroCny={balance} spend7dMicroCny={spend7d} />
      </div>
      <p className="mt-4 max-w-2xl text-base leading-7 text-[var(--muted)]">
        {open ? '新建密钥后可一键导入 CC Switch（Claude Code / Codex）或 Cherry Studio，也可复制配置手动填写。' : '当前 API 尚未开放；以下密钥仅用于开发管理。'}
      </p>

      <div className={`mt-8 ${card}`}>
        {open && live.length > 0
          ? <CreateKey groups={live.map((g) => ({ id: g.id, displayName: g.displayName, blurb: g.blurb }))} siteName={site.name} />
          : <p className="text-base text-[var(--muted)]">{open ? '暂无可用的模型分组。' : 'API 开放前暂不新建密钥。'}</p>}
      </div>

      {keys.length === 0 ? (
        <p className={`mt-10 ${panel} text-base text-[var(--muted)]`}>暂无密钥。</p>
      ) : (
        <div className={`mt-10 ${tableWrap}`}>
          <table className={`${table} min-w-[720px]`}>
            <thead className={thead}>
              <tr>
                <th className={th}>名称</th>
                <th className={th}>分组</th>
                <th className={th}>密钥</th>
                <th className={`${th} whitespace-nowrap`}>创建时间</th>
                <th className={`${th} whitespace-nowrap`}>最近使用</th>
                <th className={`${th} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id} className="border-t border-[var(--border)]">
                  <td className={td}>
                    <span className="font-medium">{k.name}</span>
                    {k.status !== 'active' && (
                      <span className="ml-2 inline-block whitespace-nowrap rounded-md bg-[var(--muted)]/15 px-2 py-0.5 text-[13px] font-medium text-[var(--muted)]">
                        已禁用
                      </span>
                    )}
                  </td>
                  <td className={td}>
                    {open && live.length > 0 && needsGroup(k.productGroup) ? (
                      <form action={chooseKeyGroup} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={k.id} />
                        <select name="group" aria-label="选择分组" className="rounded-md border border-[var(--border)] bg-transparent px-2 py-1 text-sm">
                          {live.map((g) => <option key={g.id} value={g.id}>{g.displayName}</option>)}
                        </select>
                        <button className="text-sm text-[var(--accent)] underline underline-offset-2">选分组并启用</button>
                      </form>
                    ) : (
                      <span className="inline-block whitespace-nowrap rounded-md bg-[var(--accent)]/12 px-2 py-0.5 text-[13px] font-medium text-[var(--accent)]">
                        {nameOf(k.productGroup)}
                      </span>
                    )}
                  </td>
                  <td className={td}>
                    <span className="block whitespace-nowrap font-mono text-sm text-[var(--muted)]">{k.keyPrefix}</span>
                    {canUse(k) && (k.keyCipher ? <CopyKey id={k.id} /> : <span className="whitespace-nowrap text-[13px] text-[var(--muted)]">重新生成后可复制</span>)}
                  </td>
                  <td className={`${td} whitespace-nowrap text-sm text-[var(--muted)]`}>{fmtDate(k.createdAt)}</td>
                  <td className={`${td} whitespace-nowrap text-sm text-[var(--muted)]`}>{fmtDate(k.lastUsedAt)}</td>
                  <td className={td}>
                    <div className="flex justify-end gap-3">
                      {canUse(k) && k.keyCipher && <AddToCcSwitch id={k.id} siteName={site.name} />}
                      {open && !needsGroup(k.productGroup) && <RegenerateKey id={k.id} name={k.name} prefix={k.keyPrefix ?? ''} siteName={site.name} />}
                      {!(k.status !== 'active' && needsGroup(k.productGroup)) && <form action={toggleKey}>
                        <input type="hidden" name="id" value={k.id} />
                        <input type="hidden" name="next" value={k.status === 'active' ? 'disabled' : 'active'} />
                        <button className="whitespace-nowrap text-sm text-[var(--muted)] underline underline-offset-2 hover:text-[var(--fg)]">
                          {k.status === 'active' ? '禁用' : '启用'}
                        </button>
                      </form>}
                      <form action={deleteKey}>
                        <input type="hidden" name="id" value={k.id} />
                        <button className="whitespace-nowrap text-sm text-red-500 underline underline-offset-2">删除</button>
                      </form>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
