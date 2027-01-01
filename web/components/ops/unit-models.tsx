'use client'
import { useActionState, useState } from 'react'
import Link from 'next/link'
import { configureUnit, toggleUnit } from '@/app/actions/units'
export type UnitRow = { id: string; modelId: string; name: string; kind: string; unit: string; prices: Record<string, string>; costs: Record<string, string> | null; upstream: { provider: string; origin: string; upstreamModel: string; credentialRef: string } | null; status: string; version: number; note: string; gatewayOpen: boolean }
const KIND: Record<string, string> = { image: '图片', video: '视频', audio: '音频' }
const UNIT: Record<string, string> = { image: '张', second: '秒', request: '条', kchar: '千字符' }
function Model({ m, grants }: { m: UnitRow; grants: string[] }) {
  const [saved, save, saving] = useActionState(configureUnit, undefined)
  const [toggled, toggle, toggling] = useActionState(toggleUnit, undefined)
  const live = m.status === 'live'
  return <details className="rounded-xl border border-border p-4">
    <summary className="cursor-pointer"><b>{m.modelId}</b> {m.name !== m.modelId && <span className="text-muted">{m.name}</span>} · {KIND[m.kind] ?? '其他'} · {Object.entries(m.prices).map(([k, v]) => k + ' ¥' + v + '/' + (UNIT[m.unit] ?? m.unit)).join('，')} · <span className={live ? 'text-green-700' : 'text-muted'}>{live ? '在售' : '未在售'}</span></summary>
    {m.note && <p className="mt-2 text-xs text-muted">来源：{m.note}</p>}
    {!m.gatewayOpen && <p className="mt-2 text-sm text-amber-700">该类型暂无调用接口，可先配置，暂不能上线。</p>}
    {live && <p className="mt-2 text-sm text-muted">在售时配置是锁住的，要先下架才能改。改售价不用下架，到 <Link href="/ops-2f8a/prices" className="underline">模型售价</Link> 页改。</p>}
    <form action={save} className="mt-3 grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="id" value={m.id} /><input type="hidden" name="version" value={m.version} />
      <label>上游地址<select name="grant" disabled={live} defaultValue={m.upstream ? m.upstream.provider + ' ' + m.upstream.origin : ''} className="block w-full rounded border p-2"><option value="" disabled>请选择</option>{grants.map(g => <option key={g}>{g}</option>)}</select></label>
      <label>上游模型 ID<input name="upstreamModel" disabled={live} defaultValue={m.upstream?.upstreamModel ?? m.modelId} className="block w-full rounded border p-2" /></label>
      <label>密钥位置<input name="credentialRef" disabled={live} defaultValue={m.upstream?.credentialRef ?? ''} placeholder="secret:ROUTE_KEY_IMAGE" className="block w-full rounded border p-2 font-mono" /></label>
      {Object.keys(m.prices).map(k => <label key={k}>「{k}」成本（元/{UNIT[m.unit] ?? m.unit}，售价 ¥{m.prices[k]}）<input name={'cost:' + k} disabled={live} inputMode="decimal" defaultValue={m.costs?.[k] ?? ''} className="block w-full rounded border p-2" /></label>)}
      {!live && <button disabled={saving} className="rounded border p-2">{saving ? '保存中…' : '保存配置'}</button>}
    </form>
    {saved && <p role="status" className={saved.ok ? 'text-green-700' : 'text-red-700'}>{saved.message}</p>}
    <form action={toggle} className="mt-3"><input type="hidden" name="id" value={m.id} /><input type="hidden" name="version" value={m.version} /><input type="hidden" name="live" value={live ? '0' : '1'} />
      <button disabled={toggling || (!live && !m.gatewayOpen)} onClick={e => { if (live && !window.confirm('确认下架 ' + m.modelId + '？客户会马上不能调用，重新上线前一直停用。')) e.preventDefault() }} className="rounded border p-2">{live ? '下架' : '上线'}</button></form>
    {toggled && <p role="status" className={toggled.ok ? 'text-green-700' : 'text-red-700'}>{toggled.message}</p>}
  </details>
}
export function UnitModels({ models, grants, waiting }: { models: UnitRow[]; grants: string[]; /** 待核对的扣款笔数，在「异常对账」页处理 */ waiting: number }) {
  const [q, setQ] = useState(''), [kind, setKind] = useState('all'), [status, setStatus] = useState('all')
  const hit = (m: UnitRow) => (kind === 'all' || m.kind === kind) && (status === 'all' || m.status === status) && (m.modelId + ' ' + m.name + ' ' + Object.keys(m.prices).join(' ')).toLowerCase().includes(q.trim().toLowerCase())
  const n = models.filter(hit).length, box = 'rounded-lg border border-border px-3 py-2'
  return <div className="space-y-6">
    {waiting > 0 && <p className="rounded border border-red-500/40 bg-red-500/[0.04] p-3 text-sm">有 {waiting} 笔扣款待核对，请到 <Link href="/ops-2f8a/reviews#units" className="underline">异常对账</Link> 处理。</p>}
    {models.length ? <>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="搜索模型" placeholder="搜索模型或规格" value={q} onChange={e => setQ(e.target.value)} className={box} />
        <select aria-label="按类型筛选" value={kind} onChange={e => setKind(e.target.value)} className={box}><option value="all">全部类型</option>{[...new Set(models.map(m => m.kind))].map(k => <option key={k} value={k}>{KIND[k] ?? '其他'}</option>)}</select>
        <select aria-label="按状态筛选" value={status} onChange={e => setStatus(e.target.value)} className={box}><option value="all">全部状态</option><option value="live">在售</option><option value="draft">未在售</option></select>
        <span className="text-sm text-muted">{n === models.length ? `共 ${n} 个` : `找到 ${n} 个，共 ${models.length} 个`}</span>
      </div>
      {/* 只隐藏不卸载，换搜索词时正在填的内容还在 */}
      <section className="space-y-3">{models.map(m => <div key={m.id} hidden={!hit(m)}><Model m={m} grants={grants} /></div>)}{n === 0 && <p className="text-muted">没有符合条件的模型。</p>}</section>
    </> : <p className="text-muted">还没有按张、按秒的模型。在「模型目录」导入价格表后，会出现在这里。</p>}
  </div>
}
