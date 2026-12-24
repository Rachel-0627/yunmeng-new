import { and, eq } from 'drizzle-orm'
import { users } from '../db/schema'
import type { Tx } from './commission'
export async function assertAdmin(tx: Tx, actorId: string) {
  const [actor] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, actorId), eq(users.role, 'admin'), eq(users.status, 'active')))
  if (!actor) throw new Error('未授权')
}
