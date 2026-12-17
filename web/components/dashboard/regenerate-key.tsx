'use client'
/** 密钥列表每行的「重新生成」：先确认，成功后弹窗显示新密钥（只此一次）+ 复制 + 一键连接。 */
import { useActionState, useState } from 'react'
import { regenerateKey } from '@/app/actions/key-regenerate'
import type { CreateKeyState } from '@/app/actions/keys'
import { ConnectPanel } from './connect-panel'

export function RegenerateKey({ id, name, prefix, siteName }: { id: string; name: string; prefix: string; siteName: string }) {
  const [state, action, pending] = useActionState<CreateKeyState, FormData>(regenerateKey, undefined)
  const [copied, setCopied] = useState(false)
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setCopied(false) } }
  const confirmFirst = (e: React.FormEvent<HTMLFormElement>) => {
    if (!confirm(`重新生成「${name}」？\n\n旧密钥会立即作废，正在使用它的客户端（Claude Code、Codex 等）需要换成新密钥。名称、分组和设置不变。`)) e.preventDefault()
  }
  return (
    <>
      <form action={action} onSubmit={confirmFirst}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="prefix" value={prefix} />
        <button disabled={pending || state?.ok === true} className="text-xs text-[var(--accent)] underline underline-offset-2 disabled:opacity-50">
          {pending ? '生成中…' : '重新生成'}
        </button>
      </form>
      {state?.ok === false && <span role="alert" className="text-xs text-red-500">{state.error}</span>}
      {state?.ok && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 text-left">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-[var(--accent)] bg-[var(--bg)] p-5">
            <h3 className="text-sm font-semibold">「{state.name}」已重新生成（{state.group}），请立即保存</h3>
            <p className="mt-1.5 text-sm text-[var(--muted)]">新密钥只显示这一次，旧密钥已作废。</p>
            <div className="mt-3 flex items-center gap-2">
              <code className="flex-1 overflow-x-auto rounded border border-[var(--border)] px-3 py-2 font-mono text-[14px]">{state.plaintext}</code>
              <button onClick={() => copy(state.plaintext)} className="shrink-0 rounded-md bg-[var(--accent)] px-3 py-2 text-sm font-medium text-white">{copied ? '已复制' : '复制'}</button>
            </div>
            <ConnectPanel origin={state.origin} siteName={siteName} apiKey={state.plaintext} protocol={state.protocol} models={state.models} />
            <button onClick={() => location.reload()} className="mt-4 text-sm text-[var(--muted)] underline underline-offset-2 hover:text-[var(--fg)]">我已保存，完成</button>
          </div>
        </div>
      )}
    </>
  )
}
