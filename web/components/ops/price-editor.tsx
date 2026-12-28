'use client'
/** 后台「现在的价格」：按模型手动改三档价格，佣金比例跟着新价格实时重算（服务端保存时会再算一遍）。 */
import { useState, useTransition } from 'react'
import { saveModelPrices } from '@/app/actions/member-prices'
import { formatCny } from '@/lib/money'
import { commissionBps, type CommissionRules } from '@/lib/partner/commission-rate'
import { displayRate } from '@/lib/pricing/catalog'
import { officialTag } from '@/lib/pricing/official-prices'
import type { TierRow } from '@/lib/pricing/tier-view'
import { OfficialBadge } from '@/components/marketing/official-badge'

const num = 'px-4 py-3 text-right tabular-nums', button = 'whitespace-nowrap rounded-lg border border-[var(--border)] px-3 py-1.5 text-[15px] font-medium hover:border-[var(--accent)] disabled:opacity-60'
const HEAD = ['进货价', '标准会员', '高级会员', '企业合作', '标准会员佣金', '高级会员佣金']
type Draft = { standard: string; agent: string; channel: string }
const plain = (v: string | null | undefined) => v === null || v === undefined ? '' : displayRate(v).slice(1)
const draftOf = (r: TierRow): Draft => ({ standard: plain(r.standard), agent: plain(r.member?.agent ?? r.standard), channel: plain(r.member?.channel) })
const FIELDS = [['standard', '标准会员价'], ['agent', '高级会员价'], ['channel', '企业合作价']] as const

export function PriceEditor({ rows, fee, rules }: { rows: TierRow[]; fee: number; /** 没配置时不能改价 */ rules: CommissionRules | null }) {
  const [editing, setEditing] = useState<string | null>(null), [saved, setSaved] = useState<{ modelId: string; message: string } | null>(null)
  const groups = [...Map.groupBy(rows, r => r.modelId)]
  return <div className="mt-4 overflow-x-auto rounded-xl border border-[var(--border)]"><table className="w-full min-w-[1120px] text-[15px]">
    <thead className="bg-[var(--card)] text-left text-[var(--muted)]"><tr><th className="px-4 py-3 font-medium">模型</th><th className="px-4 py-3 font-medium">计费项</th>{HEAD.map(h => <th key={h} className="px-4 py-3 text-right font-medium">{h}</th>)}</tr></thead>
    {groups.map(([id, list]) => rules && editing === id
      ? <EditGroup key={id} modelId={id} rows={list} fee={fee} rules={rules} onClose={message => { setEditing(null); setSaved(message ? { modelId: id, message } : null) }} />
      : <tbody key={id}>{list.map((r, i) => <tr key={r.variant} className="border-t border-[var(--border)] align-top">
        <td className="px-4 py-3 font-medium">{i === 0 && <><div>{id}</div><button type="button" disabled={!rules || editing !== null} title={!rules ? '服务器还没配置佣金规则' : editing ? '先保存或取消正在改的模型' : undefined} onClick={() => { setEditing(id); setSaved(null) }} aria-label={'修改 ' + id + ' 的价格'} className={button + ' mt-2'}>修改</button>{saved?.modelId === id && <p role="status" className="mt-2 text-sm font-normal text-[var(--accent)]">{saved.message}</p>}</>}</td>
        <td className="px-4 py-3 text-[var(--muted)]">{r.item}{r.stale && <div className="text-sm text-amber-800 dark:text-amber-300">设好会员价后又单独改过标准价</div>}</td>
        <td className={num}>{displayRate(r.cost)}</td>
        <td className={num}>{displayRate(r.standard)}<div><OfficialBadge tag={officialTag(id, r.variant, r.standard)} /></div></td>
        <td className={num}>{r.member ? displayRate(r.agent) : '—'}</td>
        <td className={num}>{r.member ? <>{displayRate(r.channel)}{r.noChannel && <div className="text-sm text-[var(--muted)]">同高级价</div>}</> : '—'}</td>
        <td className={num}><Commission r={r} standard={r.standard} bps={r.standardBps} fee={fee} /></td><td className={num}><Commission r={r} standard={r.standard} bps={r.agentBps} fee={fee} /></td>
      </tr>)}</tbody>)}
  </table></div>
}
function Commission({ r, standard, bps, fee, was }: { r: TierRow; standard: string; bps: number | null; fee: number; was?: number | null }) {
  if (bps === null || r.cost === null) return <>—</>
  const profit = Number(standard) * (1 - fee / 10_000) - Number(r.cost)
  return <>{bps / 100}%（{formatCny(Math.max(0, Math.floor(profit * bps * 100)))}）{was !== undefined && was !== bps && <div className="text-sm text-amber-800 dark:text-amber-300">{was === null ? '原来没有' : '原来 ' + was / 100 + '%'}</div>}</>
}
function EditGroup({ modelId, rows, fee, rules, onClose }: { modelId: string; rows: TierRow[]; fee: number; rules: CommissionRules; onClose: (message?: string) => void }) {
  const [drafts, setDrafts] = useState(() => rows.map(draftOf)), [error, setError] = useState(''), [busy, start] = useTransition()
  const changed = rows.map((r, i) => FIELDS.some(([k]) => drafts[i][k].trim() !== draftOf(r)[k]) )
  const count = changed.filter(Boolean).length
  const save = () => {
    const lines = rows.flatMap((r, i) => changed[i] ? [r.item + '：标准 ' + drafts[i].standard + '，高级 ' + drafts[i].agent + '，企业 ' + (drafts[i].channel.trim() || '同高级价')] : [])
    if (!window.confirm(modelId + ' 改成下面的价格？保存后网站马上按新价格收费。\n\n' + lines.join('\n'))) return
    setError('')
    start(async () => {
      const edits = rows.flatMap((r, i) => changed[i] ? [{ variant: r.variant, seen: { standard: r.standard, agent: r.member?.agent ?? null, channel: r.member?.channel ?? null }, standard: drafts[i].standard.trim(), agent: drafts[i].agent.trim(), channel: drafts[i].channel.trim() }] : [])
      const result = await saveModelPrices(modelId, edits).catch(() => ({ ok: false, message: '网络出错，没有确认是否保存，请刷新页面看一下' }))
      if (result.ok) onClose(result.message); else setError(result.message)
    })
  }
  return <tbody className="bg-[var(--accent)]/5">
    {rows.map((r, i) => {
      const d = drafts[i], valid = [d.standard, d.agent].every(v => Number(v) > 0) && r.cost !== null
      const bps = !changed[i] ? r : valid ? commissionBps({ category: r.category, variant: r.variant, standard: Number(d.standard), agent: Number(d.agent), cost: Number(r.cost), feeBps: fee }, rules) : null
      return <tr key={r.variant} className="border-t border-[var(--border)] align-top"><td className="px-4 py-3 font-medium">{i === 0 && modelId}</td><td className="px-4 py-3 text-[var(--muted)]">{r.item}</td><td className={num}>{displayRate(r.cost)}</td>
        {FIELDS.map(([k, name]) => <td key={k} className="px-4 py-2 text-right"><input value={d[k]} onChange={e => setDrafts(drafts.map((x, j) => j === i ? { ...x, [k]: e.target.value } : x))} inputMode="decimal" disabled={busy} aria-label={r.item + ' ' + name} placeholder={k === 'channel' ? '同高级价' : ''} className="w-28 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-right tabular-nums" />{k === 'standard' && <div className="mt-1"><OfficialBadge tag={officialTag(modelId, r.variant, d.standard)} /></div>}</td>)}
        {(['standardBps', 'agentBps'] as const).map(k => <td key={k} className={num}><Commission r={r} standard={d.standard} bps={bps?.[k] ?? null} fee={fee} was={changed[i] && bps ? r[k] : undefined} /></td>)}
      </tr>
    })}
    <tr><td colSpan={8} className="px-4 pb-4 pt-1"><div className="flex flex-wrap items-center justify-end gap-3">
      {error ? <p role="alert" className="text-[15px] text-red-600">{error}</p> : <p className="text-sm text-[var(--muted)]">佣金比例按新价格自动算，不用填。企业价留空就按高级价收。</p>}
      <button type="button" disabled={busy} onClick={() => onClose()} className={button}>取消</button>
      <button type="button" disabled={busy || !count} onClick={save} className="rounded-lg bg-[var(--accent)] px-4 py-2 text-[15px] font-medium text-white disabled:opacity-50 dark:text-black">{busy ? '保存中…' : count ? '保存 ' + count + ' 个规格' : '保存'}</button>
    </div></td></tr>
  </tbody>
}
