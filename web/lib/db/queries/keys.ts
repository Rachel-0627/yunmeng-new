/** API Key 查询。网关热路径,保持轻。 */
import { and, desc, eq, ne } from 'drizzle-orm'
import { db } from '../index'
import { apiKeys, users, type ApiKey, type User } from '../schema'

export type KeyWithUser = { key: ApiKey; user: User }

/** 网关鉴权用:按哈希查 key + 它的主人。禁用的 key 和封禁的用户都查不出来。 */
export async function findActiveKeyByHash(hash: string): Promise<KeyWithUser | null> {
  const [row] = await db
    .select({ key: apiKeys, user: users })
    .from(apiKeys)
    .innerJoin(users, eq(apiKeys.userId, users.id))
    .where(and(eq(apiKeys.keyHash, hash), eq(apiKeys.status, 'active'), eq(users.status, 'active')))
    .limit(1)
  return row ?? null
}

export async function listKeys(userId: string): Promise<ApiKey[]> {
  return db.select().from(apiKeys).where(and(eq(apiKeys.userId, userId),ne(apiKeys.status,'deleted'))).orderBy(desc(apiKeys.createdAt))
}

export async function touchKeyUsed(keyId: string): Promise<void> {
  await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, keyId))
}

/** 撤销而非物理删除，保留历史归属和在途结算；不能再次启用。 */
export async function revokeKey(userId:string,keyId:string){
 return db.transaction(async tx=>{
  const [user]=await tx.select({id:users.id}).from(users).where(eq(users.id,userId)).for('update')
  if(!user)return false
  const rows=await tx.update(apiKeys).set({status:'deleted'}).where(and(eq(apiKeys.id,keyId),eq(apiKeys.userId,userId),ne(apiKeys.status,'deleted'))).returning({id:apiKeys.id})
  return rows.length===1
 })
}
