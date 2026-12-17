import { site } from '@/lib/site'
import { getCurrentUser } from '@/lib/auth'
import { listKeys } from '@/lib/db/queries/keys'
import { chooseKeyGroup, deleteKey, toggleKey } from '@/app/actions/keys'
import { getGroups, liveGroups } from '@/lib/pricing/groups'
import { CreateKey } from '@/components/dashboard/create-key'
import { RegenerateKey } from '@/components/dashboard/regenerate-key'
import { getBalanceMicroCny } from '@/lib/credits'
import { spendSinceMicroCny } from '@/lib/db/queries/usage'
import { LowBalance } from '@/components/dashboard/low-balance'

export const metadata = { title: `API 密钥 — ${site.name}` }

const fmtDate = (d: Date | null) =>
  d ? new Date(d).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'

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

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">API 密钥</h1>

      {/* 建完 key 正要去调 API,这是最该提醒余额的时刻 */}
      <div className="mt-6">
        <LowBalance balanceMicroCny={balance} spend7dMicroCny={spend7d} />
      </div>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--muted)]">
        {open ? '新建密钥后可一键导入 CC Switch（Claude Code / Codex）或 Cherry Studio，也可复制配置手动填写。' : '当前 API 尚未开放；以下密钥仅用于开发管理。'}
      </p>

      <div className="mt-8">
        {open && live.length > 0
          ? <CreateKey groups={live.map((g) => ({ id: g.id, displayName: g.displayName, blurb: g.blurb }))} siteName={site.name} />
          : <p className="text-sm text-muted">{open ? '暂无可用的模型分组。' : 'API 开放前暂不新建密钥。'}</p>}
      </div>

      {keys.length === 0 ? (
        <p className="mt-10 text-sm text-[var(--muted)]">暂无密钥。</p>
      ) : (
        <div className="mt-10 overflow-x-auto rounded-lg border border-[var(--border)]">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-[var(--card)] text-left text-xs tracking-wide text-[var(--muted)]">
              <tr>
                <th className="px-4 py-3 font-medium">名称</th>
                <th className="px-4 py-3 font-medium">分组</th>
                <th className="px-4 py-3 font-medium">密钥</th>
                <th className="px-4 py-3 font-medium">创建时间</th>
                <th className="px-4 py-3 font-medium">最近使用</th>
                <th className="px-4 py-3 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id} className="border-t border-[var(--border)]">
                  <td className="px-4 py-3">
                    <span className="font-medium">{k.name}</span>
                    {k.status !== 'active' && (
                      <span className="ml-2 rounded bg-[var(--muted)]/15 px-1.5 py-0.5 font-mono text-[12px] text-[var(--muted)]">
                        已禁用
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {open && live.length > 0 && needsGroup(k.productGroup) ? (
                      <form action={chooseKeyGroup} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={k.id} />
                        <select name="group" aria-label="选择分组" className="rounded border border-[var(--border)] bg-transparent px-1.5 py-0.5 text-xs">
                          {live.map((g) => <option key={g.id} value={g.id}>{g.displayName}</option>)}
                        </select>
                        <button className="text-xs text-[var(--accent)] underline underline-offset-2">选分组并启用</button>
                      </form>
                    ) : (
                      <span className="rounded bg-[var(--accent)]/12 px-1.5 py-0.5 font-mono text-[12px] text-[var(--accent)]">
                        {nameOf(k.productGroup)}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--muted)]">{k.keyPrefix}</td>
                  <td className="px-4 py-3 text-[var(--muted)]">{fmtDate(k.createdAt)}</td>
                  <td className="px-4 py-3 text-[var(--muted)]">{fmtDate(k.lastUsedAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-3">
                      {open && !needsGroup(k.productGroup) && <RegenerateKey id={k.id} name={k.name} prefix={k.keyPrefix ?? ''} siteName={site.name} />}
                      {!(k.status !== 'active' && needsGroup(k.productGroup)) && <form action={toggleKey}>
                        <input type="hidden" name="id" value={k.id} />
                        <input type="hidden" name="next" value={k.status === 'active' ? 'disabled' : 'active'} />
                        <button className="text-xs text-[var(--muted)] underline underline-offset-2 hover:text-[var(--fg)]">
                          {k.status === 'active' ? '禁用' : '启用'}
                        </button>
                      </form>}
                      <form action={deleteKey}>
                        <input type="hidden" name="id" value={k.id} />
                        <button className="text-xs text-red-500 underline underline-offset-2">删除</button>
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
