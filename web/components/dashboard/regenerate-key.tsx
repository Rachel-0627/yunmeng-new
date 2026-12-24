'use client'
/** 密钥列表每行的「重新生成」：先确认，成功后弹窗显示新密钥 + 复制 + 一键连接。 */
import { useActionState } from 'react'
import { regenerateKey } from '@/app/actions/key-regenerate'
import type { CreateKeyState } from '@/app/actions/keys'
import { KeyDialog } from './key-dialog'

export function RegenerateKey({ id, name, prefix, siteName }: { id: string; name: string; prefix: string; siteName: string }) {
  const [state, action, pending] = useActionState<CreateKeyState, FormData>(regenerateKey, undefined)
  const confirmFirst = (e: React.FormEvent<HTMLFormElement>) => {
    if (!confirm(`重新生成「${name}」？\n\n旧密钥会立即作废，正在使用它的客户端（Claude Code、Codex 等）需要换成新密钥。名称、分组和设置不变。`)) e.preventDefault()
  }
  return (
    <>
      <form action={action} onSubmit={confirmFirst}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="prefix" value={prefix} />
        <button disabled={pending || state?.ok === true} className="whitespace-nowrap text-sm text-[var(--accent)] underline underline-offset-2 disabled:opacity-50">
          {pending ? '生成中…' : '重新生成'}
        </button>
      </form>
      {state?.ok === false && <span role="alert" className="text-sm text-red-500">{state.error}</span>}
      {state?.ok && <KeyDialog state={state} siteName={siteName} title={`「${state.name}」已重新生成（${state.group}）`} note={state.saved ? '旧密钥已作废。关掉后，也可以在密钥列表里再次复制或导入。' : '新密钥只显示这一次，请立即保存。旧密钥已作废。'} closeLabel={state.saved ? '完成' : '我已保存，完成'} onClose={() => location.reload()} />}
    </>
  )
}
