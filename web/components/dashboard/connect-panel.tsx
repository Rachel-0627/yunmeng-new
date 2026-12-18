'use client'
/** 新建密钥后的一键连接面板：深链接按钮 + 可复制配置。密钥只在本页内存中，不发往第三方。 */
import { useState } from 'react'
import { buildConnect, chatModels, preferredCodexModel, type ConnectProtocol } from '@/lib/connect/links'
export function ConnectPanel({ origin, siteName, apiKey, protocol, models }: { origin: string; siteName: string; apiKey: string; protocol: ConnectProtocol; models: string[] }) {
  const [copied, setCopied] = useState<string | null>(null)
  // 模型下拉：只列对话模型。Claude 默认「不指定」（Claude Code 用自带默认），Codex 默认 preferredCodexModel。
  const options = chatModels(models)
  const [model, setModel] = useState(protocol === 'anthropic' ? '' : preferredCodexModel(options))
  let built: ReturnType<typeof buildConnect>
  try { built = buildConnect({ origin, siteName, apiKey, protocol, models, model: model || undefined }) } catch (e) { return <p className="text-sm text-red-500">{e instanceof Error ? e.message : '接口地址配置有误'}</p> }
  const copy = async (id: string, text: string) => { try { await navigator.clipboard.writeText(text); setCopied(id); setTimeout(() => setCopied(null), 2000) } catch { setCopied(null) } }
  return <div className="mt-5 space-y-4">
    {options.length > 0 && <label className="block text-sm font-medium">使用的模型
      <select value={model} onChange={e => setModel(e.target.value)} className="ml-2 rounded border border-[var(--border)] bg-transparent px-2 py-1 text-sm">
        {protocol === 'anthropic' && <option value="">Claude Code 默认（不指定）</option>}
        {options.map(m => <option key={m} value={m}>{m}</option>)}
      </select>
      <span className="mt-1 block text-xs font-normal text-[var(--muted)]">下面的一键导入 CC Switch 和各段配置会跟着改成所选模型；Cherry Studio 导入后在它的设置里勾选模型。</span>
    </label>}
    <div>
      <h4 className="text-sm font-semibold">一键连接</h4>
      <p className="mt-1 text-xs text-[var(--muted)]">点按钮会打开对应软件并弹出导入确认，地址和密钥已自动填好。没装的话先下载：<a className="underline" href="https://github.com/farion1231/cc-switch/releases" target="_blank" rel="noreferrer">CC Switch</a> · <a className="underline" href="https://www.cherry-ai.com/download" target="_blank" rel="noreferrer">Cherry Studio</a></p>
      <div className="mt-2 flex flex-wrap gap-2">{built.links.map(l => <a key={l.id} href={l.url} title={l.hint} className="rounded-md bg-[var(--accent)] px-3 py-2 text-sm font-medium text-white">{l.label}</a>)}</div>
      {built.links.filter(l => l.warning).map(l => <p key={l.id + '-warn'} role="alert" className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">⚠ {l.label}：{l.warning}</p>)}
      <ul className="mt-1 text-xs text-[var(--muted)]">{built.links.map(l => <li key={l.id}>{l.label}：{l.hint}</li>)}</ul>
    </div>
    <div className="space-y-3">
      <h4 className="text-sm font-semibold">手动配置（复制粘贴）</h4>
      {built.snippets.map(s => <div key={s.id} className="rounded-md border border-[var(--border)] p-3">
        <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{s.title}</span><button onClick={() => copy(s.id, s.text)} className="shrink-0 rounded border border-[var(--border)] px-2 py-1 text-xs">{copied === s.id ? '已复制' : '复制'}</button></div>
        <p className="mt-1 text-xs text-[var(--muted)]">{s.hint}</p>
        <pre className="mt-2 overflow-x-auto rounded bg-[var(--bg)] p-2 font-mono text-[12px] leading-5">{s.text}</pre>
      </div>)}
    </div>
  </div>
}
