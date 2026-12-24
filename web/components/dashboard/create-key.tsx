'use client'
/**
 * 建 key 表单 + 一次性明文展示。
 * 明文只在 action 返回值里存在,不落库也不进 URL,刷新即消失。
 */
import { useActionState, useState } from 'react'
import { createKey, type CreateKeyState } from '@/app/actions/keys'
import { ConnectPanel } from './connect-panel'

type GroupOption = { id: string; displayName: string; blurb: string }

export function CreateKey({ groups, siteName }: { groups: GroupOption[]; siteName: string }) {
  const [state, formAction, pending] = useActionState<CreateKeyState, FormData>(createKey, undefined)
  const [copied, setCopied] = useState(false)

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  if (state?.ok) {
    return (
      <div className="rounded-lg border border-[var(--accent)] bg-[var(--accent)]/[0.04] p-5">
        <h3 className="text-lg font-semibold">
          {state.group} 密钥已创建
        </h3>
        <p className="mt-2 text-[15px] leading-7 text-[var(--muted)]">
          {state.saved ? '直接点下面的按钮导入最省事。关掉后，也可以在下方的密钥列表里再次复制或导入。' : '密钥只显示这一次，请立即保存。直接点下面的按钮导入最省事。'}
        </p>
        <div className="mt-3 flex items-center gap-2">
          <code className="flex-1 overflow-x-auto rounded border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-[14px]">
            {state.plaintext}
          </code>
          <button
            onClick={() => copy(state.plaintext)}
            className="shrink-0 rounded-md bg-[var(--accent)] px-3 py-2 text-sm font-medium text-white"
          >
            {copied ? '已复制' : '复制'}
          </button>
        </div>
        <ConnectPanel origin={state.origin} siteName={siteName} apiKey={state.plaintext} protocol={state.protocol} models={state.models} maxInput={state.maxInput} />
        <button
          onClick={() => location.reload()}
          className="mt-4 text-sm text-[var(--muted)] underline underline-offset-2 hover:text-[var(--fg)]"
        >
          {state.saved ? '完成' : '我已保存，完成'}
        </button>
      </div>
    )
  }

  return (
    <form action={formAction} className="flex flex-wrap items-end gap-3">
      {groups.length > 1 && (
        <div className="w-full">
          <span className="block text-[15px] font-medium">模型分组</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {groups.map((g, i) => (
              <label
                key={g.id}
                className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border)] px-3.5 py-2.5 text-[15px] has-[:checked]:border-[var(--accent)] has-[:checked]:bg-[var(--accent)]/[0.04]"
              >
                <input type="radio" name="group" value={g.id} defaultChecked={i === 0} className="mt-1" />
                <span>
                  <span className="font-medium">{g.displayName}</span>
                  <span className="block text-sm text-[var(--muted)]">{g.blurb}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="mt-2.5 text-sm leading-6 text-[var(--muted)]">
            每把密钥只能调用所属分组的模型（如 Claude 分组用于 Claude Code，GPT 分组用于 Codex / ChatGPT 式客户端）。
          </p>
        </div>
      )}
      {groups.length === 1 && <input type="hidden" name="group" value={groups[0].id} />}
      <div className="min-w-[220px] flex-1">
        <label htmlFor="name" className="block text-[15px] font-medium">
          密钥名称
        </label>
        <input
          id="name"
          name="name"
          required
          maxLength={60}
          placeholder="例如：我的电脑 · Claude Code"
          className="mt-2 w-full rounded-lg border border-[var(--border)] bg-transparent px-3.5 py-2.5 text-base outline-none focus:border-[var(--accent)]"
        />
      </div>
      <button
        type="submit"
        disabled={pending}
        className="rounded-lg bg-[var(--accent)] px-5 py-2.5 text-base font-medium text-white disabled:opacity-60"
      >
        {pending ? '创建中…' : '创建密钥'}
      </button>
      {state?.ok === false && (
        <p role="alert" className="w-full text-sm text-red-500">
          {state.error}
        </p>
      )}
    </form>
  )
}
