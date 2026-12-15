import type { Config } from 'drizzle-kit'
import { requireCnyDevDatabaseUrl } from './lib/db/dev-url'

export default {
  schema: './lib/db/schema.ts',
  out: './drizzle-cny',
  dialect: 'postgresql',
  dbCredentials: { url: requireCnyDevDatabaseUrl(process.env.YUNMENG_CNY_DEV_DATABASE_URL) },
} satisfies Config
