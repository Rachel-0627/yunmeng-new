'use client'
import { useState } from 'react'

/** 文字旁边的小「复制」按钮 */
export function CopyText({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* 浏览器不允许时，用户可手动选中复制 */ } }
  return <button type="button" onClick={copy} aria-label={copied ? '已复制' : label} className="shrink-0 text-sm font-medium text-[var(--accent)]">{copied ? '已复制' : '复制'}</button>
}
