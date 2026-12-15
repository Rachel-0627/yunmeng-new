/**
 * 数据库连接。
 * 用全局单例,避免 Next.js 热重载时反复建连接池把数据库连满。
 */
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { resolveDatabaseUrl } from './dev-url'
import * as schema from './schema'

const globalForDb = globalThis as unknown as { __yunmengCnySql?: ReturnType<typeof postgres> }

function connectionString(): string {
  return resolveDatabaseUrl()
}

const url = connectionString()
// Vercel 等无服务器平台：每个实例只开 1～2 条连接（实例很多，连多了会把数据库连满），
// 并关闭预编译语句，以兼容 Neon/Supabase 的连接池代理（事务模式）。
const serverless = Boolean(process.env.VERCEL)
const sql =
  globalForDb.__yunmengCnySql ??
  postgres(url, {
    max: Number(process.env.YUNMENG_DB_POOL) || (serverless ? 2 : process.env.NODE_ENV === 'production' ? 20 : 3),
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: !serverless,
  })

if (process.env.NODE_ENV !== 'production') globalForDb.__yunmengCnySql = sql

export const db = drizzle(sql, { schema })
export { schema }

/** 健康检查:连不上就抛错,给启动自检和监控用 */
export async function pingDb(): Promise<boolean> {
  await sql`select 1`
  return true
}
