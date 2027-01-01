/**
 * 改价记录与补退。金额单位微元，价格为元的十进制字符串。
 * 2027-01-01 起取消会员等级和邀请返佣：member_prices、member_settings、commission_settlements、settlement_runs
 * 和 schema-partner.ts 里的表都不再读写，只保留历史数据。
 */
import { pgTable, uuid, text, bigint, integer, jsonb, numeric, timestamp, index, primaryKey, uniqueIndex } from 'drizzle-orm/pg-core'
import type { PriceRow } from '../pricing/price-types'

const money = (name: string) => bigint(name, { mode: 'number' })
const at = (name: string) => timestamp(name, { withTimezone: true })
const rate = (name: string) => numeric(name, { precision: 18, scale: 6 })

/** 每个规格一行。variant：Token 模型是 input/output/cacheRead/cacheWrite，其余是 unit_models 里的规格名。标准会员价仍以模型自身售价为准。 */
export const memberPrices = pgTable('member_prices', {
  modelId: text('model_id').notNull(),
  variant: text('variant').notNull(),
  /** 导入时的标准会员价；和现在的售价不同，说明之后单独改过标准价 */
  standard: rate('standard').notNull(),
  agent: rate('agent').notNull(),
  channel: rate('channel'), // 空 = 没有企业价，按高级会员价收
  standardBps: integer('standard_bps').notNull(), // 邀请人是标准会员时的佣金比例
  agentBps: integer('agent_bps').notNull(),
  actorId: uuid('actor_id').notNull(),
  updatedAt: at('updated_at').notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.modelId, t.variant] })])

/** 每次改价（导入或手动）的预览与结果，保留改之前的价格，可撤回最近一次。见 lib/pricing/price-import.ts。 */
export const memberPriceBatches = pgTable('member_price_batches', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorId: uuid('actor_id').notNull(),
  fileName: text('file_name').notNull(),
  rows: jsonb('rows').$type<PriceRow[]>().notNull(),
  status: text('status').notNull().default('preview'), // preview | committed | reverted
  createdAt: at('created_at').notNull().defaultNow(),
  expiresAt: at('expires_at').notNull(),
  committedAt: at('committed_at'),
})

/** 只有一行（id=1）。 */
export const memberSettings = pgTable('member_settings', {
  id: integer('id').primaryKey(),
  /** 收款等手续费占消费额的比例，算佣金时先扣掉 */
  feeBps: integer('fee_bps').notNull().default(300),
  actorId: uuid('actor_id'),
  updatedAt: at('updated_at').notNull().defaultNow(),
})

/** 每个邀请人每个月最多一行；period 是佣金所属月份（北京时间 YYYY-MM）。 */
export const commissionSettlements = pgTable('commission_settlements', {
  id: uuid('id').primaryKey().defaultRandom(),
  inviterId: uuid('inviter_id').notNull(),
  period: text('period').notNull(),
  /** 截至该月、这次参与结算的佣金 */
  grossMicroCny: money('gross_micro_cny').notNull(),
  /** 从中扣掉的、以前补退要收回的佣金 */
  clawbackMicroCny: money('clawback_micro_cny').notNull().default(0),
  paidMicroCny: money('paid_micro_cny').notNull(),
  /** 这次没有发、留到以后的佣金 */
  heldMicroCny: money('held_micro_cny').notNull().default(0),
  heldReason: text('held_reason'), // locked | paused | inactive | flagged
  settledAt: at('settled_at').notNull().defaultNow(),
}, t => [uniqueIndex('commission_settlements_uq').on(t.inviterId, t.period), index('commission_settlements_period_idx').on(t.period)])

/** 每个月的结算整体跑完后写一行，之后不再重复跑。 */
export const settlementRuns = pgTable('settlement_runs', {
  period: text('period').primaryKey(),
  finishedAt: at('finished_at').notNull().defaultNow(),
})

/** 补退：把一笔已结算的消费退给客户。clawback 开头的列是以前收回佣金用的，不再写。 */
export const chargeRefunds = pgTable('charge_refunds', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestId: uuid('request_id').notNull(),
  userId: uuid('user_id').notNull(),
  amountMicroCny: money('amount_micro_cny').notNull(),
  reason: text('reason').notNull(),
  actorId: uuid('actor_id').notNull(),
  inviterId: uuid('inviter_id'),
  /** 收回的佣金总额 */
  clawbackMicroCny: money('clawback_micro_cny').notNull().default(0),
  /** none 没有佣金 | direct 还没结算，直接去掉 | next 已发放，从以后的结算扣 */
  clawbackMode: text('clawback_mode').notNull().default('none'),
  /** next：还没扣完的部分 */
  clawbackLeftMicroCny: money('clawback_left_micro_cny').notNull().default(0),
  /** direct：那笔佣金所属月份；next：最近一次从哪个月的佣金里扣 */
  clawbackPeriod: text('clawback_period'),
  createdAt: at('created_at').notNull().defaultNow(),
}, t => [index('charge_refunds_request_idx').on(t.requestId), index('charge_refunds_inviter_idx').on(t.inviterId, t.createdAt)])
