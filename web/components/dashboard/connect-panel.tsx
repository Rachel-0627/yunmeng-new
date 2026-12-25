'use client'
/** 新建密钥后的一键连接面板：深链接按钮 + 可复制配置。密钥只在本页内存中，不发往第三方。 */
import { useState } from 'react'
import { buildConnect, buildMediaConnect, chatModels, preferredCodexModel, type ConnectProtocol } from '@/lib/connect/links'
import { DEFAULT_IMAGE, DEFAULT_VIDEO } from '@/lib/mcp/defaults'
export function ConnectPanel({ origin, siteName, apiKey, protocol, models, maxInput }: { origin: string; siteName: string; apiKey: string; protocol: ConnectProtocol; models: string[]; maxInput?: number }) {
  const [copied, setCopied] = useState<string | null>(null)
  // 模型下拉：只列对话模型。Claude 默认「不指定」（Claude Code 用自带默认），Codex 默认 preferredCodexModel。
  const options = chatModels(models)
  const [model, setModel] = useState(protocol === 'anthropic' ? '' : preferredCodexModel(options))
  let built: ReturnType<typeof buildConnect>, media: ReturnType<typeof buildMediaConnect>
  try { built = buildConnect({ origin, siteName, apiKey, protocol, models, model: model || undefined, maxInput }); media = buildMediaConnect({ origin, apiKey }) } catch (e) { return <p className="text-sm text-red-500">{e instanceof Error ? e.message : '接口地址配置有误'}</p> }
  const copy = async (id: string, text: string) => { try { await navigator.clipboard.writeText(text); setCopied(id); setTimeout(() => setCopied(null), 2000) } catch { setCopied(null) } }
  // 对话客户端（带模型选择）、Codex 生图生视频、聊天软件各一张卡片：用途、按钮、导入后去哪里看
  const [main, ...others] = built.links
  const cards = [main, media.link, ...others]
  return <div className="mt-5 space-y-5">
    <div>
      <h4 className="text-base font-semibold">你想用云梦做什么？</h4>
      <p className="mt-1 text-sm leading-6 text-[var(--muted)]">每个按钮只管自己那一项，互不影响。要用哪个就点哪个，都要就各点一次。</p>
      <div className="mt-3 space-y-3">{cards.map(l => <section key={l.id} className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4">
        <h5 className="text-[15px] font-semibold">{l.title}</h5>
        {l === main && options.length > 0 && <label className="mt-2 block text-sm">对话模型
          <select value={model} onChange={e => setModel(e.target.value)} className="ml-2 rounded border border-[var(--border)] bg-transparent px-2 py-1 text-sm">
            {protocol === 'anthropic' && <option value="">Claude Code 默认（不指定）</option>}
            {options.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>}
        {l === media.link && <div className="mt-2 space-y-1 text-sm leading-6 text-[var(--muted)]">
          <p>上面的对话模型不影响这里。平时的对话可以继续用你原来的账号，只有生图、生视频、生音频扣云梦余额。</p>
          <p><span className="font-medium text-[var(--fg)]">选择或更换模型：</span>不用设置，在 Codex 里直接说。例如「列出云梦的生图模型和价格」，或「用云梦的 gpt-image-2.5-sunburst 画一只橘猫」。不说就用默认的 {DEFAULT_IMAGE} 和 {DEFAULT_VIDEO}，音频按用途自动选。</p>
        </div>}
        <a href={l.url} className="mt-3 inline-block rounded-md bg-[var(--accent)] px-3 py-2 text-sm font-medium text-white">{l.label}</a>
        {l.warning && <p role="alert" className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">⚠ {l.warning}</p>}
        <p className="mt-2 text-sm leading-6"><span className="font-medium">导入后去哪里看：</span>{l.after}</p>
        <p className="mt-1 text-xs leading-5 text-[var(--muted)]">{l.hint}{l === media.link && '以前导入过的，请先在「MCP」页面删除「yunmeng」再导入，否则会继续用旧密钥。'}</p>
      </section>)}</div>
      <p className="mt-2 text-xs text-[var(--muted)]">还没装软件？下载 <a className="underline" href="https://github.com/farion1231/cc-switch/releases" target="_blank" rel="noreferrer">CC Switch</a> · <a className="underline" href="https://www.cherry-ai.com/download" target="_blank" rel="noreferrer">Cherry Studio</a></p>
    </div>
    <div className="space-y-3">
      <h4 className="text-sm font-semibold">手动配置（复制粘贴）</h4>
      <p className="text-xs text-[var(--muted)]">不用上面的按钮时才需要。对话配置会使用上面选的对话模型。</p>
      {[...built.snippets, media.snippet].map(s => <div key={s.id} className="rounded-md border border-[var(--border)] p-3">
        <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{s.title}</span><button onClick={() => copy(s.id, s.text)} className="shrink-0 rounded border border-[var(--border)] px-2 py-1 text-xs">{copied === s.id ? '已复制' : '复制'}</button></div>
        <p className="mt-1 text-xs text-[var(--muted)]">{s.hint}</p>
        <pre className="mt-2 overflow-x-auto rounded bg-[var(--bg)] p-2 font-mono text-[12px] leading-5">{s.text}</pre>
      </div>)}
    </div>
  </div>
}
