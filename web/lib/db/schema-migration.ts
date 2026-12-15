import { pgTable,integer,uuid,text,bigint,timestamp,uniqueIndex } from 'drizzle-orm/pg-core'
/** 包括零余额用户的不可重复迁移凭证；独立于历史流水。 */
export const newapiMigrationReceipts=pgTable('newapi_migration_receipts',{
 sourceUserId:integer('source_user_id').primaryKey(),
 userId:uuid('user_id').notNull(),
 quota:text('quota').notNull(),
 quotaPerYuan:integer('quota_per_yuan').notNull(),
 microCny:bigint('micro_cny',{mode:'number'}).notNull(),
 sourceFingerprint:text('source_fingerprint').notNull(),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[uniqueIndex('newapi_migration_receipts_user_uq').on(t.userId)])
