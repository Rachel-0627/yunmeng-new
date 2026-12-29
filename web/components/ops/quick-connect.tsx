'use client'
import { useActionState, useState } from 'react'
import { testConnection, connectChatGPT } from '@/app/actions/quick-connect'
type Grant = { origin: string; label: string }
const COST_FIELDS = [['input', '输入'], ['output', '输出'], ['cacheRead', '缓存读'], ['cacheWrite', '缓存写']] as const
export function QuickConnect({ grants, liveEnabled }: { grants: Grant[]; liveEnabled: boolean }) {
  const [origin, setOrigin] = useState(grants[0]?.origin ?? '')
  const [apiKey, setApiKey] = useState('')
  const [tested, test, testing] = useActionState(testConnection, undefined)
  const [done, connect, connecting] = useActionState(connectChatGPT, undefined)
  const candidates = tested?.ok && tested.origin === origin ? tested.candidates ?? [] : []
  return <div className="space-y-6">
    <section className="rounded-xl border border-border p-4 space-y-3">
      <h2 className="font-semibold">① 填写 API Key 并测试连接</h2>
      <form action={test} className="grid gap-3 sm:grid-cols-2">
        <label>上游地址<select name="origin" value={origin} onChange={e => setOrigin(e.target.value)} className="block w-full rounded border p-2">{grants.map(g => <option key={g.origin} value={g.origin}>{g.label} · {g.origin}</option>)}</select></label>
        <label>OpenAI API Key<input name="apiKey" type="password" autoComplete="off" required value={apiKey} onChange={e => setApiKey(e.target.value)} placeholder="sk-..." className="block w-full rounded border p-2" /></label>
        <button disabled={testing || !apiKey} className="rounded border p-2 sm:col-span-2">{testing ? '测试中…' : '测试连接并读取模型列表'}</button>
      </form>
      {tested && <p role="status" className={tested.ok ? 'text-green-700' : 'text-red-700'}>{tested.message}</p>}
      <p className="text-sm text-muted">Key 只在点「连接」时加密保存（需服务器配置 SECRETS_KEK），不会写入日志。其它 OpenAI 兼容地址需在服务器环境变量 YUNMENG_EGRESS_ALLOWLIST 中授权后才会出现在列表里。</p>
    </section>
    {candidates.length > 0 && <section className="rounded-xl border border-border p-4 space-y-3">
      <h2 className="font-semibold">② 勾选模型、填写进货成本并连接</h2>
      <form action={connect} className="space-y-3">
        <input type="hidden" name="origin" value={origin} /><input type="hidden" name="apiKey" value={apiKey} />
        <div className="grid gap-3 sm:grid-cols-3">
          <label>产品分组标识<input name="groupId" defaultValue="gpt" required pattern="[a-z][a-z0-9-]{1,31}" className="block w-full rounded border p-2" /></label>
          <label>分组显示名<input name="groupName" defaultValue="GPT" className="block w-full rounded border p-2" /></label>
          <label>成本来源说明<input name="evidence" required minLength={5} defaultValue="OpenAI 官方价按汇率折算" className="block w-full rounded border p-2" /></label>
        </div>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left"><th>选择</th><th>模型</th><th>售价（元 / 百万 Token：输入/输出/缓存读/缓存写）</th>{COST_FIELDS.map(([, l]) => <th key={l}>{l}成本</th>)}</tr></thead>
          <tbody>{candidates.map(c => <tr key={c.upstreamModel} className="border-t border-border">
            <td><input type="checkbox" name="model" value={c.upstreamModel} disabled={!c.priced} /></td>
            <td className="font-mono">{c.upstreamModel}{c.status === 'active' && <span className="ml-2 rounded bg-green-600/10 px-1.5 font-sans text-xs text-green-700">在售</span>}{!c.priced && <span className="block text-xs text-muted">{c.modelRowId ? '缺售价或上下文上限' : '本站未导入'}</span>}</td>
            <td>{c.prices ? [c.prices.input, c.prices.output, c.prices.cacheRead ?? '—', c.prices.cacheWrite ?? '—'].map(x => x === '—' ? x : Number(x).toString()).join(' / ') : '—'}</td>
            {COST_FIELDS.map(([k]) => <td key={k}>{c.priced && c.prices && c.prices[k] !== null ? <input name={k + ':' + c.upstreamModel} inputMode="decimal" className="w-20 rounded border p-1" /> : '—'}</td>)}
          </tr>)}</tbody></table></div>
        <label className="flex items-center gap-2"><input type="checkbox" name="goLive" defaultChecked /> 探测通过后直接上线（否则留在「路由绑定」页等审批）</label>
        <p className="text-sm text-muted">重新连接正在用的线路时，会先探测新线路，通过才切换；没通过就继续用原来的线路和 Key，客户不受影响。不勾选「直接上线」时只探测、不切换。</p>
        {!liveEnabled && <p className="text-sm text-amber-700">提示：服务器未开启 YUNMENG_LIVE_GATEWAY=on，模型会完成上线审批，但用户请求仍不会转发到真实上游。</p>}
        <button disabled={connecting} className="rounded border p-2">{connecting ? '连接并探测中…（每个模型会发一次极小的真实请求）' : '连接 ChatGPT'}</button>
      </form>
      {done && <div role="status" className="space-y-1"><p className={done.ok ? 'text-green-700' : 'text-red-700'}>{done.message}</p>
        {done.results?.map(r => <p key={r.upstreamModel} className="text-sm"><span className="font-mono">{r.upstreamModel}</span>：{r.ok ? '✓' : '✗'} {r.message}</p>)}</div>}
    </section>}
  </div>
}
