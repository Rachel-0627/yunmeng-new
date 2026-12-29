'use client'
import { useEffect, useRef, useState } from 'react'
/** 从右边滑出的编辑面板。里面有没保存的改动时，关闭前先确认。 */
export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDialogElement>(null), dirty = useRef(false)
  useEffect(() => { const d = box.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  const close = () => { if (!dirty.current || window.confirm('还有没保存的内容，关闭后会丢失。确认关闭？')) onClose() }
  return <dialog ref={box} aria-label={title} onCancel={e => { if (e.target !== e.currentTarget) return; e.preventDefault(); close() }}
    onMouseDown={e => { if (e.target === e.currentTarget) close() }}
    onInput={e => { if ((e.target as HTMLElement).closest('form')) dirty.current = true }} onSubmit={() => { dirty.current = false }}
    className="ml-auto mr-0 h-dvh max-h-none w-full max-w-2xl overflow-y-auto overscroll-contain border-l border-[var(--border)] bg-[var(--bg)] p-0 text-[var(--fg)] backdrop:bg-black/40">
    <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-5 py-3.5"><h2 className="break-all text-lg font-semibold">{title}</h2><button type="button" onClick={close} className="shrink-0 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm">关闭</button></div>
    <div className="p-5">{children}</div>
  </dialog>
}
/** 一个按钮，点了从右边打开面板。 */
export function DrawerButton({ label, title, className, children }: { label: string; title: string; className?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return <><button type="button" className={className} onClick={() => setOpen(true)}>{label}</button>{open && <Drawer title={title} onClose={() => setOpen(false)}>{children}</Drawer>}</>
}
