/**
 * 一次性：把在售规格的售价换成库里原来的企业合作价（没有的用高级会员价），2027-01-01 取消会员等级时用。
 * 走后台「模型售价」导入的同一套核对、换价和记录，换完能在后台撤回。默认只核对；加 --commit 才换价。不输出任何价格。
 * EXPECT_SHA256：Rachel 确认过的价格表的指纹，对不上就停。
 * 打包：npx esbuild ops/single-price-cutover.ts --bundle --platform=node --conditions=react-server --outfile=/tmp/cutover.cjs
 */
import { createHash } from 'node:crypto'
import { desc, eq } from 'drizzle-orm'
import { db } from '../lib/db'
import { memberPrices, memberPriceBatches } from '../lib/db/schema'
import { createXlsx } from '../lib/pricing/excel/xlsx'
import { commitPrices, previewPrices } from '../lib/pricing/price-import'
import { siteModels } from '../lib/pricing/price-list'
import { TOKEN_LABEL } from '../lib/pricing/price-types'

const digest = (rows: [string, string, string][]) => createHash('sha256').update(rows.map(([m, v, p]) => m + '|' + v + '|' + Number(p).toFixed(6)).sort().join('\n')).digest('hex')
async function main() {
  const want = new Map((await db.select().from(memberPrices)).map(r => [r.modelId + '|' + r.variant, r.channel ?? r.agent]))
  const site = await siteModels(), rows: [string, string, string][] = []
  for (const [id, m] of site) for (const v of m.specs.keys()) { const p = want.get(id + '|' + v); if (!p) throw new Error('在售规格没有企业价或高级价：' + id + ' ' + v); rows.push([id, v, p]) }
  const sha = digest(rows)
  console.log('在售模型', site.size, '规格', rows.length, '指纹', sha)
  if (sha !== process.env.EXPECT_SHA256) throw new Error('和确认过的价格表不一致，没有改价')
  const [last] = await db.select({ actorId: memberPriceBatches.actorId }).from(memberPriceBatches).where(eq(memberPriceBatches.status, 'committed')).orderBy(desc(memberPriceBatches.committedAt)).limit(1)
  if (!last) throw new Error('找不到上一次导入价格的管理员')
  // 视频、音频的规格名要还原成价格表的写法，导入时再按同一规则认回来
  const spec = (kind: string, v: string) => kind === 'token' ? TOKEN_LABEL[v] : v === '有参考' ? '带参考视频' : v.endsWith(' 有参考') ? '带参考视频 ' + v.slice(0, -4) : v
  const sheet = [['模型名称', '规格名称', '计费单位', '云梦成本价', '售价'], ...rows.map(([id, v, p]) => { const m = site.get(id)!; return [id, spec(m.kind, v), m.unit, m.specs.get(v)!.cost ?? '', p] })]
  const p = await previewPrices(createXlsx(sheet), '云梦单一售价-20270101.xlsx', last.actorId)
  const bad = p.rows.filter(r => r.errors.length)
  console.log('核对', p.rows.length, '行，不能导入', bad.length, '，表里没有的规格', p.missing.length)
  for (const r of bad.slice(0, 10)) console.log(' ', r.modelId, r.label, r.errors.join('；').replace(/[\d.]+/g, '*'))
  if (bad.length || p.missing.length || !process.argv.includes('--commit')) {
    await db.delete(memberPriceBatches).where(eq(memberPriceBatches.id, p.id))
    if (bad.length || p.missing.length) throw new Error('没有改价')
    return console.log('只核对，没有改价')
  }
  console.log('已换价', await commitPrices(p.id, last.actorId), '个规格')
  const now = [...await siteModels()].flatMap(([id, m]) => [...m.specs].map(([v, s]): [string, string, string] => [id, v, s.price!]))
  if (digest(now) !== sha) throw new Error('换价后复查不一致，请到后台「模型售价」撤回')
  console.log('复查一致')
}
main().then(() => process.exit(0)).catch(e => { console.error(e instanceof Error ? e.message.slice(0, 300) : e); process.exit(1) })
