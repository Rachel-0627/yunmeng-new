import { pgTable, text, integer, timestamp, uuid, jsonb, bigint, index } from 'drizzle-orm/pg-core'
import type { Usage } from '../pricing/cny'
export const rateBuckets=pgTable('rate_buckets',{
 key:text('key').primaryKey(),
 count:integer('count').notNull(),
 expiresAt:timestamp('expires_at',{withTimezone:true}).notNull(),
},t=>[index('rate_buckets_expiry_idx').on(t.expiresAt)])
/** 每个异常请求只接受一次最终人工裁决，账本与裁决在同事务写入。 */
export const budgetReviews=pgTable('budget_reviews',{
 requestId:uuid('request_id').primaryKey(),
 actorId:uuid('actor_id').notNull(),
 userId:uuid('user_id').notNull(),
 decision:text('decision').notNull(),
 evidence:text('evidence').notNull(),
 tokens:jsonb('tokens').$type<Usage>(),
 actualMicroCny:bigint('actual_micro_cny',{mode:'number'}).notNull(),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
})
