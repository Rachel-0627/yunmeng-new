'use client'
import { useState } from 'react'

/** 可复制代码块。terminal 为 true 时显示成终端窗口样式,每行首个词(命令)用强调色。 */
export function CodeBlock({ code, label, terminal = false }: { code: string; label?: string; terminal?: boolean }) {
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
    <div className={`overflow-hidden rounded-xl border border-[var(--border)] ${terminal ? 'bg-[var(--bg)]' : 'bg-[var(--card)]'}`}>
      <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--card)] px-5 py-3">
        <span className="flex items-center gap-3 font-mono text-sm text-[var(--muted)]">
          {terminal && (
            <span aria-hidden className="flex gap-1.5">
              {[0, 1, 2].map((i) => (
                <span key={i} className="h-2.5 w-2.5 rounded-full bg-[var(--border)]" />
              ))}
            </span>
          )}
          {label ?? 'shell'}
        </span>
        <button
          onClick={copy}
          className="rounded-md border border-[var(--border)] px-2.5 py-1 text-sm text-[var(--muted)] transition-colors hover:text-[var(--fg)]"
        >
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre className="overflow-x-auto px-5 py-5">
        <code className="font-mono text-[15px] leading-8">
          {terminal
            ? code.split('\n').map((line, i) => {
                const [cmd, ...rest] = line.split(' ')
                return (
                  <div key={i}>
                    {line ? (
                      <>
                        <span className="text-[var(--accent)]">{cmd}</span>
                        {rest.length ? ' ' + rest.join(' ') : ''}
                      </>
                    ) : (
                      ' '
                    )}
                  </div>
                )
              })
            : code}
        </code>
      </pre>
    </div>
  )
}
