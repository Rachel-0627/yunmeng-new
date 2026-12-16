'use client'
import { useState } from 'react'

export function CodeBlock({ code, label }: { code: string; label?: string }) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      /* 剪贴板不可用时静默失败,用户仍可手动选中复制 */
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)]">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-6 py-3">
        <span className="font-mono text-sm text-[var(--muted)]">{label ?? 'shell'}</span>
        <button
          onClick={copy}
          className="rounded-md px-2.5 py-1 text-sm text-[var(--muted)] transition-colors hover:text-[var(--fg)]"
        >
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre className="overflow-x-auto px-6 py-5">
        <code className="font-mono text-[15px] leading-8">{code}</code>
      </pre>
    </div>
  )
}
