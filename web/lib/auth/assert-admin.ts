/** 事务里再核对一次操作人是管理员。 */
import { and, eq } from 'drizzle-orm'
import type { db } from '../db'
import { users } from '../db/schema'
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
export async function assertAdmin(tx: Tx, actorId: string) {
  const [actor] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, actorId), eq(users.role, 'admin'), eq(users.status, 'active')))
  if (!actor) throw new Error('未授权')
}
