/**
 * 老站 new-api 用户、余额、API 密钥与未使用卡密迁移命令行：
 *   NEWAPI_DATABASE_URL=postgres://只读账号@旧库/new-api npm run migrate:newapi -- --groups=Claude专属:claude,…   （演练）
 *   同上再加 --apply                                                                                            （写入）
 * --groups：老站分组:新站产品分组，逗号分隔；映射不到的密钥照样迁，但为禁用状态。
 * 目标库由 YUNMENG_DATABASE_URL（生产）或 YUNMENG_CNY_DEV_DATABASE_URL（开发）决定。
 */
import postgres from 'postgres'
import { migrateNewapi } from '../lib/migrate/newapi'
import { migrateNewapiKeys } from '../lib/migrate/newapi-keys'
import { parseGroupMap } from '../lib/migrate/legacy'
import { migrateNewapiCards } from '../lib/migrate/newapi-cards'
async function main() {
  const url = process.env.NEWAPI_DATABASE_URL
  if (!url) { console.error('用法：NEWAPI_DATABASE_URL=… tsx ops/migrate-newapi.ts [--groups=老分组:新分组,…] [--apply]'); process.exit(2) }
  const groupArg = process.argv.find(a => a.startsWith('--groups='))?.slice('--groups='.length) ?? ''
  const groupMap = parseGroupMap(groupArg)
  const source = postgres(url, { max: 1, onnotice: () => {} })
  try {
    await source`set default_transaction_read_only = on`
    const apply = process.argv.includes('--apply')
    const { migratableIds, ...r } = await migrateNewapi(source, { apply, log: console.log })
    const k = await migrateNewapiKeys(source, { apply, groupMap, migratableUserIds: new Set(migratableIds), log: console.log })
    const cards = await migrateNewapiCards(source, { apply, log: console.log })
    console.log((apply ? '已写入' : '演练（未写入，加 --apply 执行）') + '：' + JSON.stringify({ users: { ...r, creditedYuan: (r.creditedMicroCny / 1e6).toFixed(2) }, keys: k, cards, groupMap: Object.fromEntries(groupMap) }, null, 2))
  } finally { await source.end() }
}
main().then(() => process.exit(0)).catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
