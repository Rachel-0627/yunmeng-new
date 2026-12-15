import { pgTable, uuid, text, timestamp, jsonb } from 'drizzle-orm/pg-core'
import type { PreviewRow, ImportCounts, UnitPreviewRow } from '../pricing/excel/types'
export const modelImportBatches=pgTable('model_import_batches',{
  id:uuid('id').primaryKey().defaultRandom(),
  actorId:text('actor_id').notNull(),
  fileHash:text('file_hash').notNull(),
  rows:jsonb('rows').$type<PreviewRow[]>().notNull(),
  unitRows:jsonb('unit_rows').$type<UnitPreviewRow[]>().notNull().default([]),
  status:text('status').notNull().default('preview'),
  counts:jsonb('counts').$type<ImportCounts>().notNull(),
  createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
  expiresAt:timestamp('expires_at',{withTimezone:true}).notNull(),
  committedAt:timestamp('committed_at',{withTimezone:true}),
})
