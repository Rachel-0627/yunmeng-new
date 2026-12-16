import { createHash } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '../../db'
import { models, productGroupSettings } from '../../db/schema-models'
import { modelImportBatches } from '../../db/schema-imports'
import { modelPriceHistory } from '../../db/schema-price-history'
import { normalizePrices, type CnyPrices } from '../cny'
import { readCnyPrices } from '../cny-store'
import { invalidateModelCache } from '../registry'
import { invalidateGroupCache } from '../groups'
import { readXlsx } from './xlsx'
import { parseSheet } from './validate'
import { countRows, type PreviewRow, type UnitPreviewRow } from './types'
import { unitModels } from '../../db/schema-unit'
const sameUnit=(a:Record<string,string>,b:Record<string,string>)=>Object.keys(a).length===Object.keys(b).length&&Object.entries(b).every(([k,v])=>a[k]===v)
const same=(a:CnyPrices|null,b:CnyPrices)=>a!==null&&(['input','output','cacheRead','cacheWrite'] as const).every(k=>a[k]===b[k])
export async function previewExcel(data:Uint8Array,actorId:string){
  if(!actorId)throw new Error('未授权')
  const {rows:incoming,skipped,unitRows:incomingUnits}=parseSheet(readXlsx(data))
  const existing=await db.select().from(models).where(inArray(models.modelId,incoming.map(r=>r.modelId)))
  const byId=new Map(existing.map(r=>[r.modelId,r]))
  const rows:PreviewRow[]=incoming.map(r=>{
    const old=byId.get(r.modelId),before=old?readCnyPrices(old):null
    const operation=!old?'new':old.status==='active'?'blocked':same(before,r.prices)?'unchanged':'changed'
    return {...r,operation,before,expectedVersion:old?.priceVersion??null,expectedRowId:old?.id??null,group:old?.productGroup??'unassigned',...(operation==='blocked'?{reason:'在售模型请先下架'}:{})}
  })
  const counts=countRows(rows)
  const existingUnits=incomingUnits.length?await db.select().from(unitModels).where(inArray(unitModels.modelId,incomingUnits.map(u=>u.modelId))):[]
  const unitById=new Map(existingUnits.map(u=>[u.modelId,u]))
  const unitRows:UnitPreviewRow[]=incomingUnits.map(u=>{
    const old=unitById.get(u.modelId)
    const unchanged=old&&old.unit===u.unit&&sameUnit(old.prices,u.prices)
    const operation=!old?'new':unchanged?'unchanged':old.status==='live'?'blocked':'changed'
    return {...u,operation,before:old?.prices??null,expectedVersion:old?.version??null,...(operation==='blocked'?{reason:'在售模型请先下架'}:{})}
  })
  const [batch]=await db.insert(modelImportBatches).values({actorId,fileHash:createHash('sha256').update(data).digest('hex'),rows,unitRows,counts,expiresAt:new Date(Date.now()+30*60*1000)}).returning()
  return {id:batch.id,rows,counts,skipped,unitRows}
}
export async function commitExcel(id:string,actorId:string){
  if(!actorId)throw new Error('未授权')
  const result=await db.transaction(async tx=>{
    const [batch]=await tx.select().from(modelImportBatches).where(and(eq(modelImportBatches.id,id),eq(modelImportBatches.actorId,actorId))).for('update')
    if(!batch)throw new Error('批次不存在或无权访问')
    if(batch.status==='committed')return {counts:batch.counts,replayed:true}
    if(batch.status!=='preview'||batch.expiresAt.getTime()<=Date.now())throw new Error('预览已过期，请重新上传')
    const counts=countRows(batch.rows)
    if(counts.blocked||batch.unitRows.some(u=>u.operation==='blocked'))throw new Error('存在被阻止的模型，请修正后重新预览')
    for(const u of [...batch.unitRows].sort((a,b)=>a.modelId.localeCompare(b.modelId))){
      const [current]=await tx.select().from(unitModels).where(eq(unitModels.modelId,u.modelId)).for('update')
      if((current?.version??null)!==u.expectedVersion)throw new Error(u.modelId+' 已变化，请重新预览')
      if(u.operation==='unchanged')continue
      if(!current){await tx.insert(unitModels).values({modelId:u.modelId,displayName:u.name||u.modelId,kind:u.kind,unit:u.unit,prices:u.prices,actorId,note:u.section.slice(0,80)});continue}
      if(current.status!=='draft')throw new Error(u.modelId+' 在售，请先下架')
      await tx.update(unitModels).set({prices:u.prices,unit:u.unit,kind:u.kind,displayName:u.name||current.displayName,version:current.version+1,actorId,updatedAt:new Date()}).where(eq(unitModels.id,current.id))
    }
    // 同样按模型 ID 顺序加锁，避免多批次交叉导入导致死锁。
    for(const row of [...batch.rows].sort((a,b)=>a.modelId.localeCompare(b.modelId))){
      const prices=normalizePrices(row.prices)
      const [current]=await tx.select().from(models).where(eq(models.modelId,row.modelId)).for('update')
      if(row.expectedRowId===null){
        if(current||row.operation!=='new')throw new Error(row.modelId+' 已变化，请重新预览')
        await tx.insert(productGroupSettings).values({groupId:'unassigned',displayName:'待分配渠道',ratio:1,status:'pending',protocol:'openai'}).onConflictDoNothing()
        const [created]=await tx.insert(models).values({modelId:row.modelId,upstreamId:row.modelId,displayName:row.modelId,productGroup:'unassigned',status:'disabled',listInput:0,listOutput:0,listCacheRead:0,listCacheWrite:0,upstreamCny:{},sellInputCny:prices.input,sellOutputCny:prices.output,sellCacheReadCny:prices.cacheRead,sellCacheWriteCny:prices.cacheWrite,priceVersion:1,maxPricedPromptTokens:null}).onConflictDoNothing({target:models.modelId}).returning({id:models.id})
        if(!created)throw new Error(row.modelId+' 已变化，请重新预览')
        await tx.insert(modelPriceHistory).values({modelRowId:created.id,version:1,prices,maxPromptTokens:null,changedBy:actorId})
        continue
      }
      if(!current||current.id!==row.expectedRowId||current.priceVersion!==row.expectedVersion||current.status!=='disabled'||current.productGroup!==row.group)throw new Error(row.modelId+' 已变化，请重新预览')
      const before=readCnyPrices(current)
      if(row.operation==='unchanged'){if(!same(before,prices))throw new Error('价格已变化，请重新预览');continue}
      if(row.operation!=='changed'||current.priceVersion>=2147483647)throw new Error('批次状态无效')
      const version=current.priceVersion+1
      await tx.update(models).set({sellInputCny:prices.input,sellOutputCny:prices.output,sellCacheReadCny:prices.cacheRead,sellCacheWriteCny:prices.cacheWrite,priceVersion:version,status:'disabled',maxPricedPromptTokens:null,updatedAt:new Date()}).where(eq(models.id,current.id))
      await tx.insert(modelPriceHistory).values({modelRowId:current.id,version,prices,maxPromptTokens:null,changedBy:actorId})
    }
    await tx.update(modelImportBatches).set({status:'committed',counts,committedAt:new Date()}).where(eq(modelImportBatches.id,id))
    return {counts,replayed:false}
  })
  invalidateModelCache();invalidateGroupCache()
  return result
}
