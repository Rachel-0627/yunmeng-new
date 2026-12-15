import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq,inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import { models,modelImportBatches,modelPriceHistory } from '../lib/db/schema'
import { createXlsx } from '../lib/pricing/excel/xlsx'
import { HEADERS } from '../lib/pricing/excel/validate'
import { previewExcel,commitExcel } from '../lib/pricing/excel/store'
const actor=randomUUID(),a='fixture-'+randomUUID(),b='aaa-fixture-'+randomUUID()
const make=(price:string,extra:string[][]=[])=>createXlsx([HEADERS,[a,price,'55','0',''],...extra])
async function main(){
 try{
  const first=await previewExcel(make('11'),actor)
  assert.equal(first.counts.new,1)
  assert.equal((await db.select().from(models).where(eq(models.modelId,a))).length,0)
  await assert.rejects(()=>commitExcel(first.id,'other'),/无权/)
  const res=await Promise.all([commitExcel(first.id,actor),commitExcel(first.id,actor)])
  assert.equal(res.filter(r=>!r.replayed).length,1)
  const [created]=await db.select().from(models).where(eq(models.modelId,a))
  assert.equal(created.status,'disabled');assert.equal(created.priceVersion,1);assert.equal(created.sellCacheWriteCny,null);assert.equal(created.productGroup,'unassigned')
  const repeat=await previewExcel(make('11'),actor);assert.equal(repeat.counts.unchanged,1);await commitExcel(repeat.id,actor)
  const update=await previewExcel(make('22'),actor);assert.equal(update.counts.changed,1)
  // b 字典序早于 a，事务会先插入 b，再因 a 版本冲突整体回滚。
  const stale=await previewExcel(make('33',[[b,'1','2','','']]),actor)
  await commitExcel(update.id,actor)
  await assert.rejects(()=>commitExcel(stale.id,actor),/变化/)
  assert.equal((await db.select().from(models).where(eq(models.modelId,b))).length,0)
  const [changed]=await db.select().from(models).where(eq(models.modelId,a));assert.equal(changed.priceVersion,2);assert.equal(changed.sellInputCny,'22.000000')
  assert.equal((await db.select().from(modelPriceHistory).where(eq(modelPriceHistory.modelRowId,created.id))).length,2)
  await db.update(models).set({status:'active'}).where(eq(models.id,created.id))
  const blocked=await previewExcel(make('44'),actor);assert.equal(blocked.counts.blocked,1)
  await assert.rejects(()=>commitExcel(blocked.id,actor),/阻止/)
  console.log('Excel 预览、批次权限、原子提交、幂等、版本冲突、上架保护通过')
 }finally{
  const found=await db.select({id:models.id}).from(models).where(inArray(models.modelId,[a,b]))
  if(found.length)await db.delete(modelPriceHistory).where(inArray(modelPriceHistory.modelRowId,found.map(r=>r.id)))
  await db.delete(models).where(inArray(models.modelId,[a,b]))
  await db.delete(modelImportBatches).where(eq(modelImportBatches.actorId,actor))
 }
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
