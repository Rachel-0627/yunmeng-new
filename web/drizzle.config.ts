import type { Config } from 'drizzle-kit'
import { resolveDatabaseUrl } from './lib/db/dev-url'

export default {
  schema: './lib/db/schema.ts',
  out: './drizzle-cny',
  dialect: 'postgresql',
  dbCredentials: { url: resolveDatabaseUrl() },
} satisfies Config
