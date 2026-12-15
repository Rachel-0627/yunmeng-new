/** 统一文本、图片、视频日限额：UTC 结算日 + 所有尚未结清的请求。
 * 调用方必须持有该用户行锁；不重复计入已预扣的单位费用。 */
import { and,eq,sql } from 'drizzle-orm'
import type { db } from '../db'
import { usageCharges,requestBudgets,unitCharges } from '../db/schema'
type Tx=Parameters<Parameters<typeof db.transaction>[0]>[0]
export async function assertDailyLimit(tx:Tx,keyId:string,limit:number|null,next:number,now=new Date()){
 if(limit===null)return
 const today=new Date(now.toISOString().slice(0,10)+'T00:00:00.000Z')
 const [text]=await tx.select({total:sql<string>`coalesce(sum(${usageCharges.revenueMicroCny}),0)`}).from(usageCharges).where(and(eq(usageCharges.keyId,keyId),sql`${usageCharges.createdAt} >= ${today.toISOString()}::timestamptz`))
 const [held]=await tx.select({total:sql<string>`coalesce(sum(${requestBudgets.reservedMicroCny}),0)`}).from(requestBudgets).where(and(eq(requestBudgets.keyId,keyId),sql`${requestBudgets.status} in ('pending','review')`))
 const [unit]=await tx.select({total:sql<string>`coalesce(sum(case when ${unitCharges.status} in ('pending','review') then ${unitCharges.heldMicroCny} when ${unitCharges.status}='settled' and ${unitCharges.updatedAt} >= ${today.toISOString()}::timestamptz then ${unitCharges.revenueMicroCny} else 0 end),0)`}).from(unitCharges).where(eq(unitCharges.keyId,keyId))
 if(BigInt(text.total)+BigInt(held.total)+BigInt(unit.total)+BigInt(next)>BigInt(limit))throw new Error('超过密钥每日限额')
}
