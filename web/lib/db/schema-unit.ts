import { pgTable, uuid, text, integer, bigint, jsonb, timestamp, index } from 'drizzle-orm/pg-core'
/**
 * 3D 非 Token 计价模型（生图按张、生视频按秒/按条、音频按秒/按千字符）。
 * prices/costs 为「规格 → 元/单位」的十进制字符串（如 {"标准":"0.2"}、{"480p":"0.4","720p":"0.9"}）。
 * 改价自动回到草稿；上线需成本齐全、每个规格毛利 ≥5%，并配置服务端授权的上游。
 */
/**
 * apiFormat：上游视频接口格式，缺省 openai（OpenAI Videos）；seedance = 泽西 Seedance 格式（duration/resolution/content[]）。
 * minSeconds / maxSeconds：该模型允许的成片秒数范围（缺省不限，仅按秒计费的视频用）。
 * refLimits：参考素材上限（图片/视频/音频/总数，缺省不限；Seedance content[] 用）。
 */
export type UnitUpstream = { provider: string; origin: string; upstreamModel: string; credentialRef: string; authStyle: 'bearer' | 'x-api-key' | 'raw'; apiFormat?: 'openai' | 'seedance'; minSeconds?: number; maxSeconds?: number; refLimits?: { image?: number; video?: number; audio?: number; total?: number } }
export const unitModels = pgTable('unit_models', {
  id: uuid('id').primaryKey().defaultRandom(),
  modelId: text('model_id').notNull().unique(),
  displayName: text('display_name').notNull().default(''),
  kind: text('kind').notNull(), // image | video | audio | other
  unit: text('unit').notNull(), // image | second | request | kchar（千字符）
  prices: jsonb('prices').$type<Record<string, string>>().notNull(),
  costs: jsonb('costs').$type<Record<string, string> | null>(),
  note: text('note').notNull().default(''),
  upstream: jsonb('upstream').$type<UnitUpstream | null>(),
  status: text('status').notNull().default('draft'), // draft | live
  version: integer('version').notNull().default(1),
  actorId: text('actor_id').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})
/** 按次预扣记录：预扣时写负流水，失败退款写正流水；未知结果转 review 由管理员处理。 */
export const unitCharges = pgTable('unit_charges', {
  requestId: uuid('request_id').primaryKey(),
  userId: uuid('user_id').notNull(),
  keyId: uuid('key_id').notNull(),
  modelId: text('model_id').notNull(),
  version: integer('version').notNull(),
  variant: text('variant').notNull(),
  units: integer('units').notNull(),
  heldMicroCny: bigint('held_micro_cny', { mode: 'number' }).notNull(),
  /** 下单时按哪一档价格收费（standard | agent | channel）；只有标准价的消费会产生佣金。 */
  priceTier: text('price_tier').notNull().default('standard'),
  /** 已停用：旧的差价算法用过，留着以便回退到旧版本。 */
  agentHeldMicroCny: bigint('agent_held_micro_cny', { mode: 'number' }),
  revenueMicroCny: bigint('revenue_micro_cny', { mode: 'number' }),
  costMicroCny: bigint('cost_micro_cny', { mode: 'number' }),
  status: text('status').notNull().default('pending'), // pending | settled | refunded | review
  reason: text('reason'),
  /** 上游返回的用量原文（如 usage.total_tokens），用于核对按 Token 计费上游的成本估算。 */
  /** 异步任务（视频）：上游任务 ID 与下单时的上游配置快照，查询/下载都走同一上游。 */
  upstreamJobId: text('upstream_job_id'),
  upstreamRoute: jsonb('upstream_route').$type<UnitUpstream | null>(),
  upstreamUsage: jsonb('upstream_usage').$type<Record<string, unknown> | null>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('unit_charges_user_idx').on(t.userId, t.createdAt)])
