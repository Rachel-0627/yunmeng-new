'use client'
/** 表格导入:选文件 → 预览 → 确认写入。预览表格本身在 xlsx-import-table.tsx */
import { useRef, useState, useTransition } from 'react'
import { previewImport, confirmImport, type PreviewState, type ConfirmState } from '@/app/actions/ops-import'
import { ImportPreviewTable } from './xlsx-import-table'

const btn = 'rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--card)] disabled:opacity-60'

export function XlsxImport() {
  const fileRef = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<PreviewState | undefined>()
  const [done, setDone] = useState<ConfirmState | undefined>()
  const [pending, start] = useTransition()

  const form = (extra?: Record<string, string>) => {
    const fd = new FormData()
    const f = fileRef.current?.files?.[0]
    if (f) fd.set('file', f)
    for (const [k, v] of Object.entries(extra ?? {})) fd.set(k, v)
    return fd
  }

  const onPreview = () =>
    start(async () => {
      setDone(undefined)
      setPreview(await previewImport(form()))
    })

  const p = preview?.ok ? preview.preview : null
  const writable = p ? p.items.filter((i) => i.kind === 'new' || i.kind === 'update').length : 0
  const onConfirm = () =>
    p &&
    start(async () => {
      const r = await confirmImport(form({ fingerprint: p.fingerprint }))
      setDone(r)
      if (r.ok) setPreview(undefined)
    })

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx"
          onChange={() => { setPreview(undefined); setDone(undefined) }}
          className="text-sm"
        />
        <button disabled={pending} onClick={onPreview} className={btn}>
          {pending && !p ? '读取中…' : '预览'}
        </button>
      </div>

      {done && <p className={`text-sm ${done.ok ? 'text-[var(--accent)]' : 'text-red-500'}`}>{done.message}</p>}
      {preview && !preview.ok && <p className="text-sm text-red-500">{preview.message}</p>}

      {preview?.parseErrors && preview.parseErrors.length > 0 && (
        <div className="rounded-md border border-red-500/40 p-3 text-sm">
          <p className="font-medium text-red-500">这些行没读进来:</p>
          <ul className="mt-1 list-disc pl-5 text-[var(--muted)]">
            {preview.parseErrors.map((e) => <li key={e}>{e}</li>)}
          </ul>
        </div>
      )}

      {preview?.ok && preview.channelError && (
        <p className="text-sm text-amber-500">{preview.channelError}</p>
      )}

      {p && (
        <>
          <ImportPreviewTable preview={p} />
          {p.missingInSheet.length > 0 && (
            <p className="text-sm text-[var(--muted)]">
              库里在售、但表里没有的模型(不会被下架,仅提示):{p.missingInSheet.join('、')}
            </p>
          )}
          <div className="flex items-center gap-3">
            <button disabled={pending || writable === 0} onClick={onConfirm} className={btn}>
              {pending ? '写入中…' : `确认写入 ${writable} 个模型`}
            </button>
            {writable === 0 && <span className="text-sm text-[var(--muted)]">没有需要写入的改动</span>}
          </div>
        </>
      )}
    </div>
  )
}
