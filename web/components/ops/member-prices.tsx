'use client'
import { useActionState, useState } from 'react'
import { confirmMemberPrices, saveFee, undoMemberPrices, uploadMemberPrices } from '@/app/actions/member-prices'
import type { MemberPriceRow } from '@/lib/pricing/member-types'
const primary = 'rounded-lg bg-[var(--accent)] px-4 py-2.5 text-[15px] font-medium text-white disabled:opacity-50 dark:text-black'
const plain = 'rounded-lg border border-[var(--border)] px-3.5 py-2 text-[15px] font-medium hover:border-[var(--accent)] disabled:opacity-60'
const n = (v: string | null) => v === null ? '—' : String(Number(v)), td = 'px-3 py-2.5', num = td + ' text-right tabular-nums'
const change = (r: MemberPriceRow) => r.before.standard ? Number(r.after.standard) / Number(r.before.standard) - 1 : 0
const pct = (x: number) => (x > 0 ? '+' : '') + (x * 100).toFixed(Math.abs(x) < 0.1 ? 1 : 0) + '%'

export function MemberPriceImport({ lastId }: { lastId?: string }) {
  const [state, upload, pending] = useActionState(uploadMemberPrices, undefined)
  return <section className="mt-10 rounded-xl border border-[var(--border)] p-5">
    <h2 className="text-lg font-semibold">导入价格表</h2>
    <p className="mt-1 text-[15px] text-[var(--muted)]">上传 Excel，只读第一张工作表。先核对，再决定要不要换价。</p>
    <form action={upload} className="mt-4 flex flex-wrap items-center gap-3"><input name="file" type="file" accept=".xlsx" required aria-label="价格表文件" className="text-[15px]" /><button disabled={pending} className={primary}>{pending ? '核对中…' : '上传并核对'}</button></form>
    {state && !state.rows && <p role="status" className={'mt-4 text-[15px] font-medium ' + (state.ok ? 'text-[var(--accent)]' : 'text-red-600')}>{state.message}</p>}
    {state?.rows && <Preview key={state.batchId} batchId={state.batchId!} rows={state.rows} missing={state.missing ?? []} ok={state.ok} message={state.message} lastId={lastId} />}
  </section>
}
function Preview({ batchId, rows, missing, ok, message, lastId }: { batchId: string; rows: MemberPriceRow[]; missing: string[]; ok: boolean; message: string; lastId?: string }) {
  const [result, confirm, busy] = useActionState(confirmMemberPrices, undefined)
  const bad = rows.filter(r => r.errors.length), up = rows.filter(r => change(r) > 0.0005), down = rows.filter(r => change(r) < -0.0005), warn = rows.filter(r => r.warnings.length)
  const views = { bad: ['不能导入', bad], up: ['标准价上涨', up], down: ['标准价下降', down], warn: ['要留意', warn], all: ['全部', rows] } as const
  const [view, setView] = useState<keyof typeof views>(bad.length ? 'bad' : 'all')
  const list = view === 'up' || view === 'down' ? [...views[view][1]].sort((a, b) => Math.abs(change(b)) - Math.abs(change(a))) : views[view][1]
  if (result?.ok) return <p role="status" className="mt-4 text-[15px] font-medium text-[var(--accent)]">{lastId === batchId ? result.message : '这次导入之后价格又有改动，请看上面「所有模型的价格」。'}</p>
  return <div className="mt-4">
    <p role="status" className={'mb-4 text-[15px] font-medium ' + (ok ? 'text-[var(--accent)]' : 'text-red-600')}>{message}</p>
    <div className="flex flex-wrap gap-2">{(Object.keys(views) as (keyof typeof views)[]).filter(k => views[k][1].length || k === 'all').map(k => <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={plain + (view === k ? ' border-[var(--accent)] text-[var(--accent)]' : '')}>{views[k][0]} {views[k][1].length}</button>)}</div>
    {missing.length > 0 && <details className="mt-3 text-[15px]"><summary className="cursor-pointer text-amber-800 dark:text-amber-300">网站在售、但表里没有的 {missing.length} 个规格：保持现在的价格，没有会员价和佣金</summary><p className="mt-2 text-sm leading-6 text-[var(--muted)]">{missing.join('、')}</p></details>}
    <div className="mt-3 max-h-[32rem] overflow-auto rounded-xl border border-[var(--border)]"><table className="w-full min-w-[1040px] text-sm"><thead className="sticky top-0 bg-[var(--card)] text-left text-[var(--muted)]"><tr>{['行', '模型', '规格'].map(h => <th key={h} className={td + ' whitespace-nowrap font-medium'}>{h}</th>)}{['进货价', '标准价现在', '标准价改成', '变化', '高级价', '企业价', '标准佣金', '高级佣金'].map(h => <th key={h} className={num + ' whitespace-nowrap font-medium'}>{h}</th>)}</tr></thead>
      <tbody>{list.map(r => { const c = change(r); return <tr key={r.row} className="border-t border-[var(--border)] align-top"><td className={td}>{r.row}</td><td className={td}>{r.modelId}{[...r.errors.map(m => [m, 'text-red-600']), ...r.warnings.map(m => [m, 'text-amber-800 dark:text-amber-300'])].map(([m, cls]) => <div key={m} className={cls}>{m}</div>)}</td><td className={td}>{r.label} / {r.unit}</td><td className={num}>{n(r.cost)}</td><td className={num}>{n(r.before.standard)}</td><td className={num + ' font-semibold'}>{n(r.after.standard)}</td><td className={num + (Math.abs(c) >= 0.3 ? ' font-semibold text-red-600' : '')}>{Math.abs(c) < 0.0005 ? '不变' : pct(c)}</td><td className={num}>{n(r.after.agent)}</td><td className={num}>{r.after.channel ? n(r.after.channel) : '同高级价'}</td><td className={num}>{r.after.standardBps / 100}%</td><td className={num}>{r.after.agentBps / 100}%</td></tr> })}</tbody></table></div>
    {ok && <form action={confirm} className="mt-4"><input type="hidden" name="batchId" value={batchId} />
      <p className="mb-3 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-[15px] text-red-700 dark:bg-red-500/10 dark:text-red-300"><strong>确认后网站马上按新价格收费。</strong>标准价上涨 {up.length} 个、下降 {down.length} 个。已经扣的钱不重算；换价后可以整体撤回。</p>
      <button disabled={busy} onClick={e => { if (!window.confirm('确认把 ' + rows.length + ' 个规格换成新价格？网站马上按新价格收费。')) e.preventDefault() }} className={primary}>{busy ? '换价中…' : '确认换成新价格'}</button></form>}
    {result && !result.ok && <p role="alert" className="mt-3 text-[15px] text-red-600">{result.message}</p>}
  </div>
}
export function UndoImport({ batchId }: { batchId: string }) {
  const [state, action, pending] = useActionState(undoMemberPrices, undefined)
  return <form action={action} className="flex flex-wrap items-center gap-3"><input type="hidden" name="batchId" value={batchId} />{state && <span role="status" className={'text-sm ' + (state.ok ? 'text-[var(--accent)]' : 'text-red-600')}>{state.message}</span>}<button disabled={pending} onClick={e => { if (!window.confirm('撤回后，这次改动过的价格和佣金比例都回到改动之前，马上生效。确认？')) e.preventDefault() }} className={plain}>撤回这次改动</button></form>
}
export function FeeForm({ fee }: { fee: number }) {
  const [state, action, pending] = useActionState(saveFee, undefined)
  return <form action={action} className="mt-3 flex flex-wrap items-center gap-3 text-[15px]"><label className="flex items-center gap-2">占消费额<input name="fee" defaultValue={fee} inputMode="decimal" className="w-20 rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-right" />%</label><button disabled={pending} className={plain}>保存</button>{state && <span role="status" className={state.ok ? 'text-[var(--accent)]' : 'text-red-600'}>{state.message}</span>}</form>
}
