import { eq, sql } from 'drizzle-orm'
import { db } from '../db'
import { models } from '../db/schema-models'
import { readCnyPrices } from './cny-store'
import { publicPrice, type PublicPrice } from './catalog'
export async function listPublicPrices():Promise<PublicPrice[]>{
 const rows=await db.select({modelId:models.modelId,displayName:models.displayName,priceVersion:models.priceVersion,publicPreviewVersion:models.publicPreviewVersion,status:models.status,sellInputCny:models.sellInputCny,sellOutputCny:models.sellOutputCny,sellCacheReadCny:models.sellCacheReadCny,sellCacheWriteCny:models.sellCacheWriteCny}).from(models).where(sql`${models.priceVersion} > 0 and (${models.publicPreviewVersion} = ${models.priceVersion} or ${models.status} = 'active')`).orderBy(models.modelId)
 return rows.flatMap(r=>{const p=publicPrice(r);return p?[p]:[]})
}
/** 仅改变展示授权，整批提交，不改变价格、路由或真实上架。 */
export async function setCatalogVisibility(items:{id:string;version:number}[],visible:boolean){
 if(!items.length||items.length>1000||new Set(items.map(i=>i.id)).size!==items.length)throw new Error('请选择 1–1000 个不重复模型')
 await db.transaction(async tx=>{
  for(const item of [...items].sort((a,b)=>a.id.localeCompare(b.id))){
   const [row]=await tx.select().from(models).where(eq(models.id,item.id)).for('update')
   if(!row||row.priceVersion!==item.version)throw new Error('模型或价格版本已变化，请刷新后重试')
   if(visible&&!readCnyPrices(row))throw new Error(row.modelId+' 尚未配置人民币价格')
   await tx.update(models).set({publicPreviewVersion:visible?row.priceVersion:null}).where(eq(models.id,row.id))
  }
 })
 return items.length
}
