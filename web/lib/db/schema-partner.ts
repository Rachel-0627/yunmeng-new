/**
 * 三档价格与邀请返佣：佣金、提现、会员申请（高级会员 agent / 企业合作 channel）。
 * 用户档位、邀请码、邀请人在 users 表。金额单位微元。
 * 2027-01-01 起取消邀请返佣和会员等级，这里的表和列都不再读写，只保留历史数据。
 */
import { pgTable, uuid, text, bigint, integer, jsonb, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'

const money = (name: string) => bigint(name, { mode: 'number' })
const at = (name: string) => timestamp(name, { withTimezone: true })

/** 一笔消费里每个计费项各算各的佣金，留作后台「怎么算出来的」。 */
export type CommissionLine = { item: string; qty: number; revenue: number; cost: number; fee: number; bps: number; amount: number }

/**
 * 有邀请人的用户每笔消费一行（request_id 唯一），没有佣金的也记，写明原因。
 * 实得佣金 = amount − reversed。每月结算时合并写一条 credit_ledger。
 */
export const commissions = pgTable('commissions', {
  requestId: uuid('request_id').primaryKey(),
  inviterId: uuid('inviter_id').notNull(),
  inviteeId: uuid('invitee_id').notNull(),
  modelId: text('model_id').notNull(),
  revenueMicroCny: money('revenue_micro_cny').notNull(),
  /** 其中用自己充值的钱付的部分，只有这部分算佣金 */
  paidMicroCny: money('paid_micro_cny').notNull().default(0),
  costMicroCny: money('cost_micro_cny').notNull().default(0),
  feeMicroCny: money('fee_micro_cny').notNull().default(0),
  feeBps: integer('fee_bps').notNull().default(0),
  lines: jsonb('lines').$type<CommissionLine[]>().notNull().default([]),
  /** 算佣金时邀请人的等级 */
  inviterTier: text('inviter_tier').notNull().default('standard'),
  amountMicroCny: money('amount_micro_cny').notNull(),
  /** 因补退或作弊收回的部分 */
  reversedMicroCny: money('reversed_micro_cny').notNull().default(0),
  status: text('status').notNull().default('pending'), // pending | credited | reversed | none
  /** none / reversed 的原因，见 lib/partner/labels.ts */
  reason: text('reason'),
  /** 佣金所属月份（北京时间 YYYY-MM） */
  period: text('period').notNull().default(''),
  createdAt: at('created_at').notNull().defaultNow(),
  /** credited 时对应的 commission_settlements.id，也是 credit_ledger.ref_id */
  releaseId: uuid('release_id'),
}, t => [index('commissions_inviter_idx').on(t.inviterId, t.status, t.createdAt), index('commissions_invitee_idx').on(t.inviteeId), index('commissions_time_idx').on(t.createdAt)])

/** 提现申请。提交时已从余额扣出（锁定），驳回时退回；同一用户同时只能有一笔待处理。 */
export const withdrawals = pgTable('withdrawals', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  amountMicroCny: money('amount_micro_cny').notNull(),
  method: text('method').notNull(), // alipay | wechat
  account: text('account').notNull(),
  payee: text('payee').notNull(),
  status: text('status').notNull().default('pending'), // pending | paid | rejected
  note: text('note').notNull().default(''),
  actorId: uuid('actor_id'),
  createdAt: at('created_at').notNull().defaultNow(),
  decidedAt: at('decided_at'),
}, t => [index('withdrawals_status_idx').on(t.status, t.createdAt), uniqueIndex('withdrawals_one_pending_uq').on(t.userId).where(sql`status = 'pending'`)])

/** 会员申请（高级会员 agent / 企业合作 channel）。通过后生成只属于申请人的兑换码，本人兑换才生效。 */
export const tierApplications = pgTable('tier_applications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  tier: text('tier').notNull(), // agent | channel
  contact: text('contact').notNull(),
  detail: text('detail').notNull(),
  status: text('status').notNull().default('pending'), // pending | approved | redeemed | rejected
  code: text('code'),
  codeExpiresAt: at('code_expires_at'),
  note: text('note').notNull().default(''),
  actorId: uuid('actor_id'),
  createdAt: at('created_at').notNull().defaultNow(),
  decidedAt: at('decided_at'),
  redeemedAt: at('redeemed_at'),
}, t => [index('tier_applications_status_idx').on(t.status, t.createdAt), uniqueIndex('tier_applications_code_uq').on(t.code), uniqueIndex('tier_applications_one_open_uq').on(t.userId).where(sql`status in ('pending','approved')`)])
