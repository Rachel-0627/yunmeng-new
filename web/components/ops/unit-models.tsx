'use client'
import { useActionState } from 'react'
import Link from 'next/link'
import { configureUnit, toggleUnit } from '@/app/actions/units'
export type UnitRow = { id: string; modelId: string; name: string; kind: string; unit: string; prices: Record<string, string>; costs: Record<string, string> | null; upstream: { provider: string; origin: string; upstreamModel: string; credentialRef: string } | null; status: string; version: number; note: string; gatewayOpen: boolean }
const UNIT: Record<string, string> = { image: '张', second: '秒', request: '条', kchar: '千字符' }
function Model({ m, grants }: { m: UnitRow; grants: string[] }) {
  const [saved, save, saving] = useActionState(configureUnit, undefined)
  const [toggled, toggle, toggling] = useActionState(toggleUnit, undefined)
  const live = m.status === 'live'
  return <details className="rounded-xl border border-border p-4">
    <summary className="cursor-pointer"><b>{m.modelId}</b> {m.name !== m.modelId && <span className="text-muted">{m.name}</span>} · {m.kind === 'image' ? '生图' : m.kind === 'video' ? '视频' : m.kind === 'audio' ? '音频' : '其他'} · {Object.entries(m.prices).map(([k, v]) => k + ' ¥' + v + '/' + (UNIT[m.unit] ?? m.unit)).join('，')} · <span className={live ? 'text-green-700' : 'text-muted'}>{live ? '在售' : '草稿'}</span></summary>
    {m.note && <p className="mt-2 text-xs text-muted">来源：{m.note}</p>}
    {!m.gatewayOpen && <p className="mt-2 text-sm text-amber-700">该类型暂无调用接口，可先配置，暂不能上线。</p>}
    <form action={save} className="mt-3 grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="id" value={m.id} /><input type="hidden" name="version" value={m.version} />
      <label>上游地址<select name="grant" disabled={live} defaultValue={m.upstream ? m.upstream.provider + ' ' + m.upstream.origin : ''} className="block w-full rounded border p-2"><option value="" disabled>请选择</option>{grants.map(g => <option key={g}>{g}</option>)}</select></label>
      <label>上游模型 ID<input name="upstreamModel" disabled={live} defaultValue={m.upstream?.upstreamModel ?? m.modelId} className="block w-full rounded border p-2" /></label>
      <label>凭据引用<input name="credentialRef" disabled={live} defaultValue={m.upstream?.credentialRef ?? ''} placeholder="secret:ROUTE_KEY_IMAGE" className="block w-full rounded border p-2 font-mono" /></label>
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
  return <div className="space-y-6">
    {waiting > 0 && <p className="rounded border border-red-500/40 bg-red-500/[0.04] p-3 text-sm">有 {waiting} 笔扣款待核对，请到 <Link href="/ops-2f8a/reviews#units" className="underline">异常对账</Link> 处理。</p>}
    <section className="space-y-3">{models.length ? models.map(m => <Model key={m.id} m={m} grants={grants} />) : <p className="text-muted">还没有按次计价模型。在「人民币定价」导入价目表后，按张/按秒计价的模型会出现在这里。</p>}</section>
  </div>
}
