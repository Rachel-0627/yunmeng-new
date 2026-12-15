/**
 * 登录身份:邮箱或老站用户名。
 *
 * 老站 new-api 用户名登录,迁来的用户大多没有邮箱。新站 users.email 必填且唯一,
 * 所以没邮箱的老用户先给一个占位邮箱(legacy-<老站ID>@users.invalid,.invalid 是保留域名,
 * 永远收不到信),界面上显示用户名;用户登录后可以在控制台补填真实邮箱。
 */
import { eq } from 'drizzle-orm'
import { db } from '../db'
import { users, type User } from '../db/schema'

const PLACEHOLDER_DOMAIN = '@users.invalid'

export const placeholderEmail = (newapiUserId: number) => `legacy-${newapiUserId}${PLACEHOLDER_DOMAIN}`
export const isPlaceholderEmail = (email: string) => email.endsWith(PLACEHOLDER_DOMAIN)

/** 界面展示用:占位邮箱的用户显示用户名 */
export function displayName(u: Pick<User, 'email' | 'username'>): string {
  return isPlaceholderEmail(u.email) ? (u.username ?? u.email) : u.email
}

/**
 * 登录框里填的内容:含 @ 先按邮箱查(不区分大小写);查不到或不含 @ 再按老站用户名查
 * (区分大小写,与老站一致;老站有些用户名里带 @ 但不是合法邮箱)。
 */
export async function findUserForLogin(identifier: string): Promise<User | null> {
  const id = identifier.trim()
  if (!id || id.length > 200) return null
  if (id.includes('@')) {
    const [byEmail] = await db.select().from(users).where(eq(users.email, id.toLowerCase())).limit(1)
    if (byEmail) return byEmail
  }
  const [byName] = await db.select().from(users).where(eq(users.username, id)).limit(1)
  return byName ?? null
}
