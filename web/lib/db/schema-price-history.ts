import { pgTable, uuid, integer, text, timestamp, jsonb, uniqueIndex, bigint } from 'drizzle-orm/pg-core'
import type { CnyPrices, PriceSnapshot } from '../pricing/cny'
import type { TokenUsage } from '../gateway/usage'
import { models } from './schema-models'

/** 每次改价产生不可变历史；模型删除不能丢失历史。 */
export const modelPriceHistory = pgTable('model_price_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  modelRowId: uuid('model_row_id').notNull().references(() => models.id),
  version: integer('version').notNull(),
  prices: jsonb('prices').$type<CnyPrices>().notNull(),
  maxPromptTokens: integer('max_prompt_tokens'),
  changedBy: text('changed_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex('model_price_history_version_uq').on(t.modelRowId, t.version)])

/** 每个服务端生成的请求 ID 只能结算一次。记录实际计价快照用于对账。 */
export const usageCharges = pgTable('usage_charges', {
  requestId: uuid('request_id').primaryKey(),
  userId: uuid('user_id').notNull(),
  keyId: uuid('key_id').notNull(),
  modelId: text('model_id').notNull(),
  priceVersion: integer('price_version').notNull(),
  snapshot: jsonb('snapshot').$type<PriceSnapshot>().notNull(),
  tokens: jsonb('tokens').$type<TokenUsage>().notNull(),
  revenueMicroCny: bigint('revenue_micro_cny', { mode: 'number' }).notNull(),
  costMicroCny: bigint('cost_micro_cny', { mode: 'number' }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
