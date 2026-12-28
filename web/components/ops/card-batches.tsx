'use client'
import { useActionState } from 'react'
import { generateBatch, voidCards } from '@/app/actions/redeem'
type Batch = { id: string; amount: string; count: number; redeemed: number; voided: number; note: string; createdAt: string; expiresAt: string | null }
export function CardBatches({ batches }: { batches: Batch[] }) {
  const [made, make, making] = useActionState(generateBatch, undefined)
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
    <table className="w-full text-sm"><thead><tr className="text-left"><th>创建时间</th><th>面额</th><th>数量</th><th>已兑换</th><th>已作废</th><th>有效期</th><th>备注</th><th></th></tr></thead>
      <tbody>{batches.map(b => <tr key={b.id} className="border-t border-border"><td>{b.createdAt}</td><td>¥{b.amount}</td><td>{b.count}</td><td>{b.redeemed}</td><td>{b.voided}</td><td>{b.expiresAt ?? '永久'}</td><td>{b.note}</td>
        <td>{b.count - b.redeemed - b.voided > 0 && <form action={doVoid}><input type="hidden" name="batchId" value={b.id} /><button disabled={voiding} onClick={e => { if (!window.confirm(`确认作废这批 ¥${b.amount} 卡密${b.note ? '（' + b.note + '）' : ''}里没用过的 ${b.count - b.redeemed - b.voided} 张？作废后不能恢复，已经卖出但没兑换的也会失效。`)) e.preventDefault() }} className="text-red-600 underline">作废未用</button></form>}</td></tr>)}</tbody></table>
    {voided && <p role="status">{voided.message}</p>}
  </div>
}
