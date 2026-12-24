'use client'
/** 显示完整密钥 + 一键导入的弹窗（重新生成、再次导入共用）。 */
import { useState } from 'react'
import type { CreateKeyState } from '@/app/actions/keys'
import { ConnectPanel } from './connect-panel'

type Ready = Extract<NonNullable<CreateKeyState>, { ok: true }>

export function KeyDialog({ state, siteName, title, note, closeLabel, onClose }: { state: Ready; siteName: string; title: string; note: string; closeLabel: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(state.plaintext); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setCopied(false) } }
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 text-left font-sans whitespace-normal text-[var(--fg)]">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[var(--accent)] bg-[var(--bg)] p-6">
        <div className="flex items-start justify-between gap-4">
          <h3 className="text-lg font-semibold">{title}</h3>
          <button onClick={onClose} className="shrink-0 text-sm text-[var(--muted)] underline underline-offset-2 hover:text-[var(--fg)]">{closeLabel}</button>
        </div>
        <p className="mt-1.5 text-sm text-[var(--muted)]">{note}</p>
        <div className="mt-3 flex items-center gap-2">
          <code className="flex-1 overflow-x-auto rounded border border-[var(--border)] px-3 py-2 font-mono text-[14px]">{state.plaintext}</code>
          <button onClick={copy} className="shrink-0 rounded-md bg-[var(--accent)] px-3 py-2 text-sm font-medium text-white">{copied ? '已复制' : '复制'}</button>
        </div>
        <ConnectPanel origin={state.origin} siteName={siteName} apiKey={state.plaintext} protocol={state.protocol} models={state.models} maxInput={state.maxInput} />
        <button onClick={onClose} className="mt-4 text-sm text-[var(--muted)] underline underline-offset-2 hover:text-[var(--fg)]">{closeLabel}</button>
      </div>
    </div>
  )
}
