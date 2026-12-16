import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db } from '../lib/db'
import { models,modelPriceHistory } from '../lib/db/schema'
import { saveCnyDraft } from '../lib/pricing/cny-store'
import { listPublicPrices,setCatalogVisibility } from '../lib/pricing/catalog-store'
async function main(){
 const id='gpt-fixture-'+randomUUID()
 const [row]=await db.insert(models).values({modelId:id,upstreamId:id,displayName:id,productGroup:'unassigned',listInput:0,listOutput:0,listCacheRead:0,listCacheWrite:0,upstreamCny:{}}).returning()
 try{
  const prices={input:'1.47',output:'7.33',cacheRead:'0',cacheWrite:null}
  await saveCnyDraft({modelRowId:row.id,expectedVersion:0,prices,maxPromptTokens:null,changedBy:'fixture'})
  assert.equal((await listPublicPrices()).some(x=>x.modelId===id),false)
  await setCatalogVisibility([{id:row.id,version:1}],true)
  const p=(await listPublicPrices()).find(x=>x.modelId===id)!
  assert.equal(p.status,'preview');assert.equal(p.prices.input,'1.470000');assert.equal('upstreamCny' in p,false)
  await saveCnyDraft({modelRowId:row.id,expectedVersion:1,prices:{...prices,input:'2'},maxPromptTokens:null,changedBy:'fixture'})
  assert.equal((await listPublicPrices()).some(x=>x.modelId===id),false)
  await assert.rejects(()=>setCatalogVisibility([{id:row.id,version:1}],true),/变化/)
  await setCatalogVisibility([{id:row.id,version:2}],true)
  await setCatalogVisibility([{id:row.id,version:2}],false)
  assert.equal((await listPublicPrices()).some(x=>x.modelId===id),false)
  assert.equal((await db.select().from(models).where(eq(models.id,row.id)))[0].status,'disabled')
  console.log('公开预览显式授权、价格版本失效、隐藏及真实上架隔离通过')
 }finally{await db.delete(modelPriceHistory).where(eq(modelPriceHistory.modelRowId,row.id));await db.delete(models).where(eq(models.id,row.id))}
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
