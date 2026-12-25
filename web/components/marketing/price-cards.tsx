/** 价格页右侧的模型卡片：文本模型一行四个价格；图像、视频、音频按规格逐行列出。 */
import { displayRate } from '@/lib/pricing/catalog'
import type { PriceModel, SpecTable } from '@/lib/pricing/price-groups'

export const modelAnchor = (id: string) => 'model-' + id
const TOKEN_FIELDS = [['input', '输入'], ['output', '输出'], ['cacheRead', '缓存读取'], ['cacheWrite', '缓存写入']] as const

function Price({ value, unit }: { value: string | null; unit?: string }) {
  if (value === null) return <span className="text-muted">—</span>
  return <span className="whitespace-nowrap tabular-nums"><span className="text-[16px] font-semibold">{displayRate(value)}</span>{unit && <span className="ml-1 text-[13px] text-muted">/ {unit}</span>}</span>
}

function Title({ m }: { m: PriceModel }) {
  return (
    <div className="min-w-0">
      <h3 className="text-[15px] font-semibold leading-snug">{m.name}{m.preview && <span className="ml-2 whitespace-nowrap rounded border border-border px-1.5 py-0.5 text-[12px] font-normal text-muted">价格预览 · 未开放</span>}</h3>
      <p className="break-all text-[13px] leading-snug text-muted">{m.id}</p>
    </div>
  )
}

function Specs({ spec }: { spec: SpecTable }) {
  return (
    <table className="mt-1.5 w-full text-[14px]">
      <thead className={spec.columns.length ? 'text-[13px] text-muted' : 'sr-only'}>
        <tr>
          <th scope="col" className="py-0.5 text-left font-normal">规格</th>
          {(spec.columns.length ? spec.columns : ['价格']).map(c => <th key={c} scope="col" className="py-0.5 pl-3 text-right font-normal">{c}</th>)}
        </tr>
      </thead>
      <tbody>
        {spec.rows.map(r => (
          <tr key={r.label}>
            <th scope="row" className="py-0.5 text-left font-normal text-muted">{r.label}</th>
            {r.prices.map((p, i) => <td key={i} className="py-0.5 pl-3 text-right"><Price value={p} unit={spec.unit} /></td>)}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Card({ m, active }: { m: PriceModel; active: boolean }) {
  const frame = `rounded-lg border bg-bg px-4 py-2.5 transition-shadow duration-500 ${active ? 'border-accent ring-2 ring-accent/30' : 'border-border'}`
  if (m.token) {
    const token = m.token
    return (
      <article id={modelAnchor(m.id)} className={`${frame} gap-4 lg:flex lg:items-center lg:justify-between`}>
        <Title m={m} />
        <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4 lg:mt-0 lg:shrink-0 lg:grid-cols-[repeat(4,104px)] lg:gap-x-3">
          {TOKEN_FIELDS.map(([k, label]) => (
            <div key={k} className="flex items-baseline justify-between gap-2 sm:block sm:text-right">
              <dt className="text-[13px] leading-snug text-muted">{label}</dt>
              <dd className="leading-snug"><Price value={token[k]} /></dd>
            </div>
          ))}
        </dl>
      </article>
    )
  }
  const spec = m.spec!, single = spec.rows.length === 1 && !spec.rows[0].label
  return (
    <article id={modelAnchor(m.id)} className={frame}>
      <div className="flex items-start justify-between gap-3">
        <Title m={m} />
        {single ? <Price value={spec.rows[0].prices[0]} unit={spec.unit} /> : <span className="shrink-0 text-[13px] text-muted">{spec.count} 个规格</span>}
      </div>
      {!single && <Specs spec={spec} />}
    </article>
  )
}

/** 「其他」里有多个厂商时，按厂商分小组并标出名字。 */
export function PriceCards({ models, activeId }: { models: PriceModel[]; activeId: string | null }) {
  const vendors = [...new Set(models.map(m => m.vendor))]
  return (
    <div className="space-y-5">
      {vendors.map(v => {
        const list = models.filter(m => m.vendor === v)
        return (
          <section key={v}>
            {models[0].tab !== v && <h2 className="mb-2 text-[14px] font-medium text-muted">{v}</h2>}
            <div className={list[0].token ? 'space-y-2' : 'grid items-start gap-2 xl:grid-cols-2'}>
              {list.map(m => <Card key={m.id} m={m} active={m.id === activeId} />)}
            </div>
          </section>
        )
      })}
    </div>
  )
}
