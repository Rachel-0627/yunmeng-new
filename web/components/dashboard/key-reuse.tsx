'use client'
/** 密钥列表每行的「复制」和「添加到 CC Switch」：点击时才向服务器取回本人的完整密钥。 */
import { useState } from 'react'
import { revealKey } from '@/app/actions/key-regenerate'
import type { CreateKeyState } from '@/app/actions/keys'
import { KeyDialog } from './key-dialog'

type Ready = Extract<NonNullable<CreateKeyState>, { ok: true }>
const link = 'whitespace-nowrap text-sm text-[var(--accent)] underline underline-offset-2 disabled:opacity-50'

export function CopyKey({ id }: { id: string }) {
  const [label, setLabel] = useState('复制')
  const flash = (text: string) => { setLabel(text); setTimeout(() => setLabel('复制'), 2500) }
  const copy = async () => {
    setLabel('复制中…')
    let failure = ''
    const text = revealKey(id).then((r) => { if (r.ok) return r.plaintext; failure = r.error; throw new Error(r.error) })
    try {
      // Safari 只允许在点击当下写剪贴板，所以把「取密钥」作为 Promise 交给它；不支持的浏览器取到后再写
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) })])
      } else await navigator.clipboard.writeText(await text)
      flash('已复制')
    } catch {
      await text.catch(() => {})
      flash(failure || '浏览器不允许复制，请点「添加到 CC Switch」查看')
    }
  }
  return <button onClick={copy} disabled={label === '复制中…'} className={link} aria-live="polite">{label}</button>
}

export function AddToCcSwitch({ id, siteName }: { id: string; siteName: string }) {
  const [state, setState] = useState<Ready | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const open = async () => {
    setPending(true); setError('')
    try { const r = await revealKey(id); if (r.ok) setState(r); else setError(r.error) } catch { setError('网络异常，请重试') }
    setPending(false)
  }
  return <>
    <button onClick={open} disabled={pending} className={link}>{pending ? '打开中…' : '添加到 CC Switch'}</button>
    {error && <span role="alert" className="text-sm text-red-500">{error}</span>}
    {state && <KeyDialog state={state} siteName={siteName} title={`使用「${state.name}」（${state.group}）`} note="同一把密钥可以导入多次。请不要把密钥发给别人。" closeLabel="关闭" onClose={() => setState(null)} />}
  </>
}
