/** 控制台共用的排版片段:页头、卡片、表格样式。各页面统一从这里取,改一处全控制台生效。 */

export function PageHeader({ title, desc }: { title: string; desc?: React.ReactNode }) {
  return (
    <header>
      <h1 className="text-[26px] font-semibold leading-tight tracking-tight">{title}</h1>
      {desc && <p className="mt-2 max-w-2xl text-[15px] leading-7 text-[var(--muted)]">{desc}</p>}
    </header>
  )
}

export function SectionTitle({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <h2 className={`text-lg font-semibold tracking-tight ${className}`}>{children}</h2>
}

/** 卡片外框 */
export const card = 'rounded-xl border border-[var(--border)] bg-[var(--bg)] p-5 shadow-[0_1px_2px_rgba(15,17,21,.04)]'
/** 灰底提示框 */
export const panel = 'rounded-xl border border-[var(--border)] bg-[var(--bg)] p-5'
/** 卡片里的小标题(指标名) */
export const statLabel = 'text-sm font-medium text-[var(--muted)]'
/** 大数字。比例字形 + 等宽数字,大字号下比等宽字体紧凑好看 */
export const statValue = 'mt-2 text-[30px] font-semibold leading-tight tracking-tight tabular-nums'

/** 表格 */
export const tableWrap = 'overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg)]'
export const table = 'w-full text-[15px]'
export const thead = 'bg-[var(--card)] text-left text-sm text-[var(--muted)]'
export const th = 'px-5 py-3.5 font-medium'
export const td = 'px-5 py-4'
export const note = 'mt-4 text-sm text-[var(--muted)]'
