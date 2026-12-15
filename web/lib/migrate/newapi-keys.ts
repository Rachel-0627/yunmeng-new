/** 独立、只读源库扫描；仅隔离目标可应用。不得输出 token 明文或哈希。 */
import { createHash } from 'node:crypto'
import type postgres from 'postgres'
import { and,eq,or,sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db'
import { requireCnyDevDatabaseUrl } from '../db/dev-url'
import { users,apiKeys,newapiMigrationReceipts,models,modelRoutes,productGroupSettings } from '../db/schema'
import { hashKey,legacyKeyPlaintext } from '../keys'
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const mappingSchema=z.array(z.object({userGroup:z.string().min(1).max(100),tokenGroup:z.string().max(100),targetGroup:z.string().min(1).max(100),models:z.array(z.string().min(1).max(128)).min(1).max(200)}).strict()).min(1).max(200)
const required=['id','user_id','key','status','name','expired_time','unlimited_quota','model_limits_enabled','model_limits','allow_ips','group','cross_group_retry','deleted_at']
const known=new Set([...required,'created_time','accessed_time','remain_quota','used_quota','auto_groups','allow_user_quota_query'])
type OldToken={id:string;owner:string;token:Record<string,unknown>;sourceUser:{id:string;email:string|null;password:string|null;status:string;quota:string|null;created_at:string|null;deleted:boolean;group:string}|null}
type Row={sourceTokenId:string;sourceUserId:string;status:'ready'|'excluded'|'blocked'|'already_migrated';reason:string}
const int=(s:string)=>/^\d{1,10}$/.test(s)&&Number(s)>0&&Number(s)<=2147483647
export async function migrateNewapiKeys(source:postgres.Sql,opts:{apply:boolean;mapping:unknown;expectedPlan?:string}){
 if(opts.apply){
  if(process.env.YUNMENG_DEPLOY_MODE==='production')throw new Error('生产密钥迁移尚未授权')
  requireCnyDevDatabaseUrl(process.env.YUNMENG_CNY_DEV_DATABASE_URL)
  if(!/^[a-f0-9]{64}$/.test(opts.expectedPlan??''))throw new Error('需要演练 planHash')
 }
 const map=mappingSchema.parse(opts.mapping).map(m=>({...m,models:[...new Set(m.models)].sort()}))
 const keys=new Set<string>()
 for(const m of map){
  const k=JSON.stringify([m.userGroup,m.tokenGroup])
  if(keys.has(k)||[m.userGroup,m.tokenGroup,m.targetGroup].some(v=>['auto','pending','unassigned','待确认'].includes(v)))throw new Error('分组映射重复或不明确')
  keys.add(k)
 }
 const old=await source.begin('isolation level repeatable read read only',async tx=>{
  const cols=await tx<{column_name:string}[]>`select column_name from information_schema.columns where table_schema='public' and table_name='tokens'`
  const names=new Set(cols.map(c=>c.column_name))
  if(required.some(c=>!names.has(c))||[...names].some(c=>!known.has(c)))throw new Error('源 tokens 表结构未核实，禁止推测权限')
  return tx<OldToken[]>`select t.id::text as id,t.user_id::text as owner,to_jsonb(t) as token,
   case when u.id is null then null else jsonb_build_object('id',u.id::text,'email',u.email,'password',u.password,'status',u.status::text,'quota',u.quota::text,'created_at',u.created_at::text,'deleted',u.deleted_at is not null,'group',u."group") end as "sourceUser"
   from public.tokens t left join public.users u on u.id=t.user_id order by t.id limit 20001`
 })
 if(old.length>20000)throw new Error('超过密钥扫描上限，需分批迁移设计')
 return db.transaction(async tx=>{
  if(opts.apply)await tx.execute(sql`select pg_advisory_xact_lock(192613,20261215)`)
  else await tx.execute(sql`set transaction isolation level repeatable read read only`)
  const rows:Row[]=[],plans:{tokenId:number;userId:string;group:string;scope:string[];hash:string}[]=[]
  const hashes=new Map<string,number>()
  for(const o of old){if(typeof o.token.key==='string'){try{const h=hashKey(legacyKeyPlaintext(o.token.key));hashes.set(h,(hashes.get(h)??0)+1)}catch{}}}
  for(const o of old){
   const t=o.token,u=o.sourceUser,row:Row={sourceTokenId:o.id,sourceUserId:o.owner,status:'blocked',reason:''};rows.push(row)
   const block=(r:string)=>{row.reason=r}
   if(!int(o.id)||!int(o.owner)){block('旧密钥或用户 ID 无效');continue}
   let hash:string
   try{hash=hashKey(legacyKeyPlaintext(typeof t.key==='string'?t.key:''))}catch{block('密钥格式待核实');continue}
   const existing=await tx.select().from(apiKeys).where(or(eq(apiKeys.newapiTokenId,Number(o.id)),eq(apiKeys.keyHash,hash)))
   if(t.deleted_at!==null||t.status!==1){
    if(existing.length){block('旧密钥状态已变更，需核对新站撤销状态');continue}
    row.status='excluded';row.reason='删除或非启用密钥，不导入';continue
   }
   if(hashes.get(hash)!==1){block('旧密钥重复');continue}
   if(t.expired_time!==-1||t.unlimited_quota!==true||t.model_limits_enabled!==false||t.cross_group_retry!==false||(t.model_limits!==null&&t.model_limits!=='')||(t.allow_ips!==null&&t.allow_ips!=='')||(t.auto_groups!==undefined&&t.auto_groups!==null&&t.auto_groups!=='')){block('有效期、有限额度、IP/模型或自动分组限制待兼容');continue}
   if(!u||u.deleted||u.status!=='1'){block('源用户不可用');continue}
   const m=map.find(x=>x.userGroup===u.group&&x.tokenGroup===t.group)
   if(!m){block('缺少明确分组及模型权限映射');continue}
   const [receipt]=await tx.select().from(newapiMigrationReceipts).where(eq(newapiMigrationReceipts.sourceUserId,Number(o.owner)))
   if(!receipt){block('用户未通过余额迁移凭证核验');continue}
   const fp=digest([u.id,(u.email??'').trim().toLowerCase(),u.password,u.status,u.quota,u.created_at,receipt.quotaPerYuan])
   const [owner]=await tx.select().from(users).where(and(eq(users.id,receipt.userId),eq(users.newapiUserId,Number(o.owner))))
   if(!owner||owner.status!=='active'||owner.role!=='user'||receipt.sourceFingerprint!==fp){block('用户映射或源数据已变化');continue}
   const [group]=await tx.select().from(productGroupSettings).where(eq(productGroupSettings.groupId,m.targetGroup))
   const bound=await tx.select({id:models.modelId}).from(modelRoutes).innerJoin(models,eq(models.id,modelRoutes.modelRowId)).where(eq(modelRoutes.productGroup,m.targetGroup))
   if(!group||!['live','pending'].includes(group.status)||m.models.some(id=>!bound.some(b=>b.id===id))){block('目标分组或模型绑定不完整');continue}
   if(existing.length){
    const k=existing[0]
    if(existing.length!==1||k.newapiTokenId!==Number(o.id)||k.keyHash!==hash||k.userId!==owner.id||k.productGroup!==m.targetGroup||!k.legacyModelScope||JSON.stringify([...k.legacyModelScope].sort())!==JSON.stringify(m.models)){block('密钥归属、哈希或权限冲突');continue}
    row.status='already_migrated';row.reason='已存在，不恢复已撤销或禁用密钥';continue
   }
   plans.push({tokenId:Number(o.id),userId:owner.id,group:m.targetGroup,scope:m.models,hash})
   row.status='ready';row.reason='符合保守迁移条件'
  }
  const planHash=digest([map,old.map(o=>digest(o)),rows,plans.map(p=>digest(p))])
  const blocked=rows.filter(r=>r.status==='blocked').length
  if(opts.apply){
   if(opts.expectedPlan!==planHash)throw new Error('演练计划已变化')
   if(blocked)throw new Error('存在阻塞密钥，禁止整批执行')
   for(const p of plans)await tx.insert(apiKeys).values({userId:p.userId,name:'旧站迁移密钥 #'+p.tokenId,productGroup:p.group,newapiTokenId:p.tokenId,keyHash:p.hash,keyPrefix:'sk-••••（旧站）',legacyModelScope:p.scope,status:'active'})
  }
  return {planHash,total:rows.length,blocked,ready:plans.length,excluded:rows.filter(r=>r.status==='excluded').length,alreadyMigrated:rows.filter(r=>r.status==='already_migrated').length,applied:opts.apply?plans.length:0,rows}
 })
}
