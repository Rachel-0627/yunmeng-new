/**
 * 会员编号：8 位数字，随机生成，看不出用户总数。只用来报给客服查账号，不能登录。
 * 已有用户在迁移 0005 里补齐；新用户注册时生成，漏掉的在打开个人中心时补上。
 */
import { randomInt } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { db } from '../db'
import { users } from '../db/schema'

/** 显示时四位一组：6183 0427 */
export const formatMemberNo = (no: string) => no.slice(0, 4) + ' ' + no.slice(4)

/** 用户报来的编号可能带空格或横线；不是 8 位数字返回 null。 */
export function parseMemberNo(input: string): string | null {
  const s = input.replace(/[\s-]/g, '')
  return /^\d{8}$/.test(s) ? s : null
}

export async function ensureMemberNo(user: { id: string; memberNo: string | null }): Promise<string> {
  if (user.memberNo) return user.memberNo
  for (let i = 0; i < 5; i++) {
    const no = String(randomInt(10_000_000, 100_000_000))
    const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.memberNo, no))
    if (taken) continue
    await db.update(users).set({ memberNo: no }).where(and(eq(users.id, user.id), isNull(users.memberNo)))
    // 并发时以先写入的为准
    const [row] = await db.select({ no: users.memberNo }).from(users).where(eq(users.id, user.id))
    if (row?.no) return row.no
  }
  throw new Error('会员编号生成失败，请重试')
}
