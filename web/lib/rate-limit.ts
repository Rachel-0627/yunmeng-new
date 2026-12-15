/** 数据库共享固定窗口；所有实例使用同一数据库时原子限流。无内存降级。 */
import { createHash } from 'node:crypto'
import { sql,lt } from 'drizzle-orm'
import { db } from './db'
import { rateBuckets } from './db/schema-security'
export function bucketKey(key:string,windowSec:number){
 return createHash('sha256').update(windowSec+':'+key).digest('hex')
}
export async function checkRate(key:string,limit:number,windowSec:number):Promise<{ok:boolean;remaining:number}>{
 if(!key||key.length>512||!Number.isSafeInteger(limit)||limit<1||limit>1000000||!Number.isSafeInteger(windowSec)||windowSec<1||windowSec>86400)throw new Error('限流配置无效')
 const expiry=sql`clock_timestamp() + make_interval(secs => ${windowSec})`
 const [row]=await db.insert(rateBuckets).values({key:bucketKey(key,windowSec),count:1,expiresAt:expiry}).onConflictDoUpdate({
  target:rateBuckets.key,set:{
   count:sql`case when ${rateBuckets.expiresAt} <= clock_timestamp() then 1 else least(${rateBuckets.count}+1,1000001) end`,
   expiresAt:sql`case when ${rateBuckets.expiresAt} <= clock_timestamp() then ${expiry} else ${rateBuckets.expiresAt} end`
  }
 }).returning({count:rateBuckets.count})
 return {ok:row.count<=limit,remaining:Math.max(0,limit-row.count)}
}
/** 运维显式执行；不得删除当前窗口。 */
export async function pruneRateBuckets(){return db.delete(rateBuckets).where(lt(rateBuckets.expiresAt,sql`clock_timestamp() - interval '1 day'`)).returning({key:rateBuckets.key})}
