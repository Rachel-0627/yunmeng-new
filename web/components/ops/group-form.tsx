'use client'
/**
 * 单个产品分组的编辑表单。新建和编辑共用 —— 差别只在标识能不能改。
 *
 * ⚠️ 标识(groupId)建后锁死:已经发出去的 API key 绑着它,
 *    改了那些 key 全部作废,而用户完全不知道发生了什么。
 */
import { useActionState } from 'react'
import { saveGroup, deleteGroup, type GroupState } from '@/app/actions/ops-groups'

export type GroupView = {
  id: string
  displayName: string
  blurb: string
  status: string
  protocol: string
  secretSlot: string
  sortOrder: number
  upstreamId: string
  /** 导入时就归在这个分组的模型数，删除前要看 */
  imported: number
}

const input = 'rounded-md border border-[var(--border)] bg-transparent px-3 py-2 text-[14px]'

export function GroupForm({
  view,
  upstreams,
  isNew = false,
}: {
  view?: GroupView
  upstreams: { id: string; displayName: string }[]
  isNew?: boolean
}) {
  const [state, action, pending] = useActionState<GroupState, FormData>(saveGroup, undefined)
  const [delState, delAction, deleting] = useActionState<GroupState, FormData>(deleteGroup, undefined)
  const v = view

  return (
    <form action={action}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-[var(--muted)]">标识（建好后不能改）</span>
          <input
            name="groupId"
            defaultValue={v?.id}
            readOnly={!isNew}
            required
            placeholder="glm"
            className={`${input} font-mono ${!isNew ? 'text-[var(--muted)]' : ''}`}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-[var(--muted)]">显示名（客户看到的）</span>
          <input name="displayName" defaultValue={v?.displayName} required placeholder="GLM" className={input} />
        </label>

        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-[12px] text-[var(--muted)]">一句话介绍</span>
          <input
            name="blurb"
            defaultValue={v?.blurb}
            placeholder="Zhipu GLM models for coding agents."
            className={input}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-[var(--muted)]">接口格式{v?.status === 'live' && '（在售分组不能改）'}</span>
          {v?.status === 'live' && <input type="hidden" name="protocol" value={v.protocol} />}
          <select name={v?.status === 'live' ? undefined : 'protocol'} disabled={v?.status === 'live'} defaultValue={v?.protocol ?? 'anthropic'} className={input}>
            <option value="anthropic">Anthropic 格式（Claude）</option>
            <option value="openai">OpenAI 格式（GPT 和多数国产模型）</option>
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-[var(--muted)]">显示顺序（小的在前）</span>
          <input name="sortOrder" type="number" min={0} defaultValue={v?.sortOrder ?? 50} className={`${input} font-mono`} />
        </label>

        <details className="text-[14px] sm:col-span-2">
          <summary className="cursor-pointer text-[var(--muted)]">旧设置（一般不用管）</summary>
          <p className="mt-2 text-[13px] leading-6 text-[var(--muted)]">这两项是旧线路留下的，只给「上游与密钥」页的测试工具用。客户的请求走「路由绑定」里填的上游和密钥，改这里不影响客户。</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-[var(--muted)]">测试用的上游</span>
              <select name="upstreamId" defaultValue={v?.upstreamId ?? ''} className={input}>
                <option value="">待分配</option>
                {upstreams.map((u) => <option key={u.id} value={u.id}>{u.displayName}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-[var(--muted)]">测试用的密钥存在哪个位置（填位置名，不要填密钥本身）</span>
              <input name="secretSlot" defaultValue={v?.secretSlot} placeholder="留空自动生成" className={`${input} font-mono`} />
            </label>
          </div>
          <a href="/ops-2f8a/credentials" className="mt-3 inline-block underline underline-offset-2">打开「上游与密钥」</a>
        </details>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-[var(--fg)] px-4 py-2 text-sm font-medium text-[var(--bg)] disabled:opacity-50"
        >
          {pending ? '保存中…' : isNew ? '创建' : '保存'}
        </button>
{[state, delState].map((m, i) => m && <span key={i} role="status" className={`text-[13px] ${m.ok ? 'text-emerald-600' : 'text-red-600'}`}>{m.message}</span>)}
      </div>

      {!isNew && v && (
        <div className="mt-3">
          <button
            type="submit"
            formAction={delAction}
            onClick={(e) => { if (!window.confirm(`确认删除分组「${v.displayName}」（${v.id}）？删除后不能恢复。还有模型、密钥或路由在用时，系统会拒绝删除。`)) e.preventDefault() }}
            disabled={deleting}
            className="text-[13px] text-[var(--muted)] underline underline-offset-2"
          >
            删除这个分组
          </button>
          {v.imported > 0 && <span className="ml-3 text-[13px] text-[var(--muted)]">有 {v.imported} 个模型归在这个分组，不能删</span>}
        </div>
      )}
    </form>
  )
}
