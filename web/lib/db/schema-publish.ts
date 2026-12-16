import { pgTable, uuid, text, integer, jsonb, timestamp, index } from 'drizzle-orm/pg-core'
import { models } from './schema-models'
import type { CnyPrices } from '../pricing/cny'
/** 1D 模拟渠道及成本预检证据。真实生产上架不使用模拟记录。 */
export const modelPublishChecks=pgTable('model_publish_checks',{
  id:uuid('id').primaryKey().defaultRandom(),
  modelRowId:uuid('model_row_id').notNull().references(()=>models.id),
  priceVersion:integer('price_version').notNull(),
  productGroup:text('product_group').notNull(),
  upstreamModel:text('upstream_model').notNull(),
  upstreamGroup:text('upstream_group').notNull(),
  channelId:integer('channel_id').notNull(),
  costs:jsonb('costs').$type<CnyPrices>().notNull(),
  prices:jsonb('prices').$type<CnyPrices>().notNull(),
  maxPromptTokens:integer('max_prompt_tokens').notNull(),
  contextWindow:integer('context_window').notNull(),
  evidence:text('evidence').notNull(),
  actorId:text('actor_id').notNull(),
  source:text('source').notNull().default('mock'),
  status:text('status').notNull().default('checked'),
  createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
  expiresAt:timestamp('expires_at',{withTimezone:true}).notNull(),
  approvedAt:timestamp('approved_at',{withTimezone:true}),
},t=>[index('publish_checks_model_idx').on(t.modelRowId,t.createdAt)])
