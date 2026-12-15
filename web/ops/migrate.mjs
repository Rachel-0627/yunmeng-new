// 3C 启动前迁移（Docker 入口调用）。只使用运行时依赖 drizzle-orm 与 postgres；迁移文件已随代码提交在 drizzle-cny/。
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'
// 迁移要用会话级咨询锁：托管库请用直连地址 YUNMENG_MIGRATE_DATABASE_URL（不走连接池代理）。
const url = process.env.YUNMENG_DEPLOY_MODE === 'production' ? (process.env.YUNMENG_MIGRATE_DATABASE_URL || process.env.YUNMENG_DATABASE_URL) : process.env.YUNMENG_CNY_DEV_DATABASE_URL
if (!url) { console.error('缺少数据库地址（YUNMENG_DATABASE_URL）'); process.exit(1) }
const sql = postgres(url, { max: 1, onnotice: () => {} })
try {
  // 多实例同时启动时用会话级咨询锁串行迁移。
  await sql`select pg_advisory_lock(7310042)`
  await migrate(drizzle(sql), { migrationsFolder: new URL('../drizzle-cny', import.meta.url).pathname })
  console.log('数据库迁移完成')
} catch (e) { console.error('数据库迁移失败', e instanceof Error ? e.message : e); process.exitCode = 1 }
finally { await sql`select pg_advisory_unlock(7310042)`.catch(() => {}); await sql.end() }
