import { pgTable, uuid, text, bigint, integer, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core'
/** 3C 卡密：只存哈希与尾号；明文只在生成时展示一次。兑换与入账同事务。 */
export const redeemBatches = pgTable('redeem_batches', {
  id: uuid('id').primaryKey().defaultRandom(),
  amountMicroCny: bigint('amount_micro_cny', { mode: 'number' }).notNull(),
  count: integer('count').notNull(),
  note: text('note').notNull().default(''),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
export const redeemCodes = pgTable('redeem_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  batchId: uuid('batch_id').notNull().references(() => redeemBatches.id),
  codeHash: text('code_hash').notNull(),
  last4: text('last4').notNull(),
  amountMicroCny: bigint('amount_micro_cny', { mode: 'number' }).notNull(),
  status: text('status').notNull().default('unused'), // unused | redeemed | void
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  redeemedBy: uuid('redeemed_by'),
  redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex('redeem_codes_hash_uq').on(t.codeHash), index('redeem_codes_batch_idx').on(t.batchId, t.status)])
