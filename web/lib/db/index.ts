/**
 * 数据库连接。
 * 用全局单例,避免 Next.js 热重载时反复建连接池把数据库连满。
 */
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { requireCnyDevDatabaseUrl } from './dev-url'
import * as schema from './schema'

const globalForDb = globalThis as unknown as { __yunmengCnySql?: ReturnType<typeof postgres> }

function connectionString(): string {
  return requireCnyDevDatabaseUrl(process.env.YUNMENG_CNY_DEV_DATABASE_URL)
}

const url = connectionString()
const sql =
  globalForDb.__yunmengCnySql ??
  postgres(url, {
    max: process.env.NODE_ENV === 'production' ? 10 : 3,
    idle_timeout: 20,
    connect_timeout: 10,
  })

if (process.env.NODE_ENV !== 'production') globalForDb.__yunmengCnySql = sql

export const db = drizzle(sql, { schema })
export { schema }

/** 健康检查:连不上就抛错,给启动自检和监控用 */
export async function pingDb(): Promise<boolean> {
  await sql`select 1`
  return true
}
