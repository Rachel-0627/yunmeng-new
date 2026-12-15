/** 国内旧站迁移：源库只读快照，目标库演练/原子写入。正式生产写入暂禁用。 */
import { createHash } from 'node:crypto'
import { and,eq,or,sql } from 'drizzle-orm'
import type postgres from 'postgres'
import { db } from '../db'
import { requireCnyDevDatabaseUrl } from '../db/dev-url'
import { users,creditLedger,newapiMigrationReceipts } from '../db/schema'
export const QUOTA_PER_YUAN=500000 // 仅历史参考，调用方必须显式确认实际比例
const MAX=BigInt(Number.MAX_SAFE_INTEGER)
function ratio(value:number){
 if(!Number.isSafeInteger(value)||value<1||value>2147483647)throw new Error('必须明确提供已核实的 quotaPerYuan 正整数')
 return BigInt(value)
}
function integer(value:string|number){
 if(typeof value==='number'&&!Number.isSafeInteger(value))throw new Error('额度超出安全整数')
 if(!/^-?\d{1,30}$/.test(String(value)))throw new Error('非法额度')
 return BigInt(value)
}
export function quotaToMicroCny(quota:string|number,quotaPerYuan:number){
 const q=integer(quota),r=ratio(quotaPerYuan)
 if(q<BigInt(0))throw new Error('负额度需人工核对')
 const scaled=q*BigInt(1000000)
 if(scaled%r!==BigInt(0)||scaled/r>MAX)throw new Error('额度无法精确转换为安全微元')
 return Number(scaled/r)
}
type OldUser={id:string;username:string;password:string|null;email:string|null;status:string;quota:string|null;created_at:string|null;deleted:boolean}
type RowStatus='ready'|'already_migrated'|'deleted'|'blocked'
type ReportRow={sourceId:string;status:RowStatus;reason:string;quota:string|null;microCny:number|null}
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const EMAIL=/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{1,63}$/
const validBcrypt=(v:string|null)=>v!==null&&/^\$2[aby]\$(0[4-9]|1[0-4])\$[./A-Za-z0-9]{53}$/.test(v)
const normalized=(s:string|null)=>(s??'').trim().toLowerCase()
export async function migrateNewapi(source:postgres.Sql,opts:{apply:boolean;quotaPerYuan:number;expectedPlan?:string}){
 ratio(opts.quotaPerYuan)
 if(opts.apply){
  if(process.env.YUNMENG_DEPLOY_MODE==='production')throw new Error('正式生产迁移尚未授权；本版禁止 apply')
  requireCnyDevDatabaseUrl(process.env.YUNMENG_CNY_DEV_DATABASE_URL)
  if(!/^[a-f0-9]{64}$/.test(opts.expectedPlan??''))throw new Error('执行必须提供演练 planHash')
 }
 const old=await source.begin('isolation level repeatable read read only',tx=>tx<OldUser[]>`select id::text as id,username,password,email,status::text as status,quota::text as quota,created_at::text,deleted_at is not null as deleted from users order by id limit 10001`)
 if(old.length>10000)throw new Error('超过单次安全扫描上限 10000 用户，需分批迁移设计')
 const emails=new Map<string,number>()
 for(const row of old)if(!row.deleted){const email=normalized(row.email);emails.set(email,(emails.get(email)??0)+1)}
 return db.transaction(async tx=>{
  if(opts.apply)await tx.execute(sql`select pg_advisory_xact_lock(192613,20261215)`)
  else await tx.execute(sql`set transaction isolation level repeatable read read only`)
  const reportRows:ReportRow[]=[],plans:{old:OldUser;id:number;email:string;micro:number;fingerprint:string}[]=[]
  let rawPositive=BigInt(0),rawNegative=BigInt(0),unconvertible=0,activeMicro=BigInt(0),deletedMicro=BigInt(0),readyMicro=BigInt(0),alreadyMicro=BigInt(0),blockedMicro=BigInt(0)
  for(const u of old){
   const email=normalized(u.email)
   const row:ReportRow={sourceId:u.id,status:'blocked',reason:'',quota:u.quota,microCny:null}
   reportRows.push(row)
   try{
    if(u.quota===null)throw new Error('额度为空')
    const q=integer(u.quota)
    if(!u.deleted){if(q>=BigInt(0))rawPositive+=q;else rawNegative+=q}
    row.microCny=quotaToMicroCny(u.quota,opts.quotaPerYuan)
   }catch(e){unconvertible++;row.reason=e instanceof Error?e.message:'额度异常'}
   if(u.deleted){row.status='deleted';row.reason='已删除账户，单独列账，不迁移';if(row.microCny!==null)deletedMicro+=BigInt(row.microCny);continue}
   if(row.microCny===null)continue
   const micro=row.microCny;activeMicro+=BigInt(micro)
   const id=Number(u.id),fp=digest([u.id,email,u.password,u.status,u.quota,u.created_at,opts.quotaPerYuan])
   const block=(reason:string)=>{row.reason=reason;blockedMicro+=BigInt(micro)}
   if(!Number.isInteger(id)||id<1||id>2147483647){block('源用户 ID 超出目标范围');continue}
   if(!EMAIL.test(email)){block('无有效邮箱');continue}
   if(emails.get(email)!>1){block('源站邮箱重复');continue}
   if(!validBcrypt(u.password)){block('密码哈希缺失或不支持，需人工恢复身份');continue}
   if(u.status!=='1'&&u.status!=='2'){block('旧站账户状态未知');continue}
   const found=await tx.select({id:users.id,email:users.email,newapiUserId:users.newapiUserId,role:users.role}).from(users).where(or(eq(users.newapiUserId,id),sql`lower(trim(${users.email}))=${email}`))
   const receipts=await tx.select().from(newapiMigrationReceipts).where(eq(newapiMigrationReceipts.sourceUserId,id))
   const ledger=await tx.select({userId:creditLedger.userId,amount:creditLedger.deltaMicroCny,type:creditLedger.type}).from(creditLedger).where(and(eq(creditLedger.refType,'newapi_migration'),eq(creditLedger.refId,String(id))))
   const receipt=receipts[0],mine=found.find(x=>x.newapiUserId===id)
   if(receipt){
    if(!mine||mine.id!==receipt.userId||found.length!==1||mine.email!==email||receipt.sourceFingerprint!==fp||receipt.microCny!==micro||receipt.quotaPerYuan!==opts.quotaPerYuan||receipt.quota!==u.quota||ledger.length!==(micro>0?1:0)||ledger.some(x=>x.userId!==mine.id||x.amount!==micro||x.type!=='adjustment')){block('既有迁移凭证、源数据或流水不一致');continue}
    row.status='already_migrated';row.reason='已核验迁移凭证';alreadyMicro+=BigInt(micro);continue
   }
   if(mine||ledger.length){block('历史迁移无新凭证或存在孤立流水，需人工核账');continue}
   if(found.length){block('目标邮箱冲突，禁止自动合并');continue}
   row.status='ready';row.reason='待迁移';readyMicro+=BigInt(micro);plans.push({old:u,id,email,micro,fingerprint:fp})
  }
  const count=(status:RowStatus)=>reportRows.filter(r=>r.status===status).length
  const blocked=count('blocked')
  const planHash=digest([opts.quotaPerYuan,old.map(u=>digest(u)),reportRows])
  if(activeMicro!==readyMicro+alreadyMicro+blockedMicro)throw new Error('迁移金额分类不平')
  if(opts.apply){
   if(planHash!==opts.expectedPlan)throw new Error('演练计划已变化，请重新演练')
   if(blocked)throw new Error('存在阻塞用户，禁止部分迁移')
   for(const p of plans){
    const ts=Number(p.old.created_at)
    const createdAt=Number.isSafeInteger(ts)&&ts>0&&ts<4102444800?new Date(ts*1000):new Date()
    // 不合并现有账户；数据库唯一索引防并发重复映射/邮箱。
    const [user]=await tx.insert(users).values({email:p.email,passwordHash:p.old.password,newapiUserId:p.id,status:p.old.status==='1'?'active':'suspended',role:'user',createdAt}).returning({id:users.id})
    if(p.micro>0)await tx.insert(creditLedger).values({userId:user.id,deltaMicroCny:p.micro,type:'adjustment',refType:'newapi_migration',refId:String(p.id),note:'旧站迁移凭证'})
    await tx.insert(newapiMigrationReceipts).values({sourceUserId:p.id,userId:user.id,quota:p.old.quota!,quotaPerYuan:opts.quotaPerYuan,microCny:p.micro,sourceFingerprint:p.fingerprint})
   }
  }
  return {mode:opts.apply?'applied':'dry_run',planHash,quotaPerYuan:opts.quotaPerYuan,totalUsers:old.length,activeUsers:old.length-count('deleted'),deletedUsers:count('deleted'),readyUsers:count('ready'),alreadyMigratedUsers:count('already_migrated'),blockedUsers:blocked,unconvertibleUsers:unconvertible,appliedUsers:opts.apply?plans.length:0,
   totals:{activePositiveQuota:rawPositive.toString(),activeNegativeQuota:rawNegative.toString(),activeConvertibleMicroCny:activeMicro.toString(),deletedConvertibleMicroCny:deletedMicro.toString(),readyMicroCny:readyMicro.toString(),alreadyMigratedMicroCny:alreadyMicro.toString(),blockedMicroCny:blockedMicro.toString(),appliedMicroCny:opts.apply?readyMicro.toString():'0'},rows:reportRows}
 })
}
