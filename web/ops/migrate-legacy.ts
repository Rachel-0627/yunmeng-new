/**
 * 旧站迁移命令行：
 *   LEGACY_DATABASE_URL=postgres://只读账号@旧库/router npm run migrate:legacy -- --rate=7.2 --groups=claude:claude,codex:gpt   （演练）
 *   同上再加 --apply                                                                                                           （写入）
 * 目标库由 YUNMENG_DATABASE_URL（生产）或 YUNMENG_CNY_DEV_DATABASE_URL（开发）决定。
 */
import postgres from 'postgres'
import { migrateLegacy, parseGroupMap } from '../lib/migrate/legacy'
const arg = (name: string) => process.argv.find(a => a.startsWith('--' + name + '='))?.split('=').slice(1).join('=')
async function main() {
  const url = process.env.LEGACY_DATABASE_URL, rate = arg('rate'), groups = arg('groups') ?? ''
  if (!url || !rate) { console.error('用法：LEGACY_DATABASE_URL=… tsx ops/migrate-legacy.ts --rate=7.2 --groups=claude:claude,codex:gpt [--apply]'); process.exit(2) }
  const source = postgres(url, { max: 1, onnotice: () => {} })
  try {
    await source`set default_transaction_read_only = on`
    const apply = process.argv.includes('--apply')
    const r = await migrateLegacy(source, { rate, groupMap: parseGroupMap(groups), apply, log: console.log })
    console.log((apply ? '已写入' : '演练（未写入，加 --apply 执行）') + '：' + JSON.stringify({ ...r, creditedYuan: (r.creditedMicroCny / 1e6).toFixed(2) }, null, 2))
  } finally { await source.end() }
}
main().then(() => process.exit(0)).catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
