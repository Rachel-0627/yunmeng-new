'use client'
import { useActionState, useState } from 'react'
import { generateBatch, voidCards } from '@/app/actions/redeem'
type Batch = { id: string; amount: string; count: number; redeemed: number; voided: number; expired: number; note: string; createdAt: string; expiresAt: string | null }
export function CardBatches({ batches }: { batches: Batch[] }) {
  const [made, make, making] = useActionState(generateBatch, undefined)
  const [q, setQ] = useState('')
  const text = q.trim().toLowerCase(), shown = batches.filter(b => (b.id.slice(0, 8) + ' ' + b.note + ' ' + b.amount).toLowerCase().includes(text))
  const [voided, doVoid, voiding] = useActionState(voidCards, undefined)
  const download = () => {
    if (!made?.codes) return
    const csv = '卡密,面额(元)\n' + made.codes.map(c => c + ',' + made.amount).join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = `卡密-${made.amount}元-${made.codes.length}张.csv`; a.click()
  }
  return <div className="space-y-6">
    <form action={make} className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-5">
      <label>面额（元）<input name="amount" required inputMode="decimal" placeholder="50" className="block w-full rounded border p-2" /></label>
      <label>数量<input name="count" type="number" min={1} max={1000} defaultValue={10} className="block w-full rounded border p-2" /></label>
      <label>有效天数（0=永久）<input name="days" type="number" min={0} max={3650} defaultValue={0} className="block w-full rounded border p-2" /></label>
      <label>备注<input name="note" maxLength={100} placeholder="如：淘宝店 12 月" className="block w-full rounded border p-2" /></label>
      <button disabled={making} className="self-end rounded border p-2">{making ? '生成中…' : '生成卡密'}</button>
    </form>
    {made && <div role="status" className="space-y-2"><p className={made.ok ? 'text-green-700' : 'text-red-700'}>{made.message}</p>
      {made.codes && <><button onClick={download} className="rounded border p-2">下载 CSV</button><pre className="max-h-64 overflow-auto rounded border p-2 font-mono text-xs">{made.codes.join('\n')}</pre></>}</div>}
    <div className="flex flex-wrap items-center gap-3"><h2 className="text-lg font-semibold">所有批次</h2><input aria-label="搜索批次" placeholder="搜索备注、编号或面额" value={q} onChange={e => setQ(e.target.value)} className="rounded-lg border border-border px-3 py-2" />{batches.length === 200 && <span className="text-sm text-muted">只列出最近 200 批，上面的汇总是全部</span>}</div>
    {shown.length === 0 ? <p className="text-muted">{batches.length ? '没有符合条件的批次。' : '还没有生成过卡密。'}</p> : <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full min-w-[960px] text-[15px]">
      <thead className="bg-card text-muted"><tr>{['编号', '创建时间', '>面额', '>数量', '>已兑换', '>还能兑换', '>已过期', '>已作废', '有效期', '备注', '操作'].map(h => <th key={h} className={'whitespace-nowrap px-3 py-3 font-medium ' + (h.startsWith('>') ? 'text-right' : 'text-left')}>{h.replace('>', '')}</th>)}</tr></thead>
      <tbody>{shown.map(b => { const left = b.count - b.redeemed - b.voided; return <tr key={b.id} className="border-t border-border"><td className="px-3 py-3 font-mono text-sm" title={b.id}>{b.id.slice(0, 8)}</td><td className="whitespace-nowrap px-3 py-3">{b.createdAt}</td>{['¥' + b.amount, b.count, b.redeemed, left - b.expired, b.expired, b.voided].map((n, i) => <td key={i} className="px-3 py-3 text-right tabular-nums">{n}</td>)}<td className="whitespace-nowrap px-3 py-3">{b.expiresAt ?? '永久'}</td><td className="px-3 py-3">{b.note}</td>
        <td className="whitespace-nowrap px-3 py-3">{left > 0 && <form action={doVoid}><input type="hidden" name="batchId" value={b.id} /><button disabled={voiding} onClick={e => { if (!window.confirm(`确认作废这批 ¥${b.amount} 卡密${b.note ? '（' + b.note + '）' : ''}里没用过的 ${left} 张？作废后不能恢复，已经卖出但没兑换的也会失效。`)) e.preventDefault() }} className="text-red-600 underline">作废未用</button></form>}</td></tr> })}</tbody></table></div>}
    {voided && <p role="status">{voided.message}</p>}
  </div>
}
