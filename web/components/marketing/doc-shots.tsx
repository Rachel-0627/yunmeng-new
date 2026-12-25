/** 接入说明里的一排截图：电脑上并排，手机上竖排，点开看原图。图片在 public/docs，已压缩好，不再经过图片优化。 */
import Image from 'next/image'

export type Shot = { file: string; width: number; height: number; caption: string }

const COLUMNS: Record<number, string> = { 1: '', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3' }

export function DocShots({ shots, className = '' }: { shots: Shot[]; className?: string }) {
  return (
    <div className={`grid items-start gap-4 ${COLUMNS[shots.length] ?? 'sm:grid-cols-3'} ${className}`}>
      {shots.map((s) => (
        <figure key={s.file}>
          <a href={`/docs/${s.file}`} target="_blank" rel="noreferrer" aria-label={`看大图：${s.caption}`}>
            <Image src={`/docs/${s.file}`} alt={s.caption} width={s.width} height={s.height} unoptimized className="h-auto w-full rounded-md border border-border" />
          </a>
          <figcaption className="mt-2 text-center text-sm text-muted">{s.caption}</figcaption>
        </figure>
      ))}
    </div>
  )
}
