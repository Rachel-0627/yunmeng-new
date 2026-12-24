/**
 * 三档价格与邀请返佣：佣金、提现、代理/渠道申请。
 * 用户档位、邀请码、邀请人在 users 表。金额单位微元。规则见 lib/partner/。
 */
import { pgTable, uuid, text, bigint, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'

const money = (name: string) => bigint(name, { mode: 'number' })
const at = (name: string) => timestamp(name, { withTimezone: true })

/** 每笔被邀请人消费最多产生一笔佣金（request_id 唯一）。入账时再写 credit_ledger。 */
export const commissions = pgTable('commissions', {
  requestId: uuid('request_id').primaryKey(),
  inviterId: uuid('inviter_id').notNull(),
  inviteeId: uuid('invitee_id').notNull(),
  modelId: text('model_id').notNull(),
  revenueMicroCny: money('revenue_micro_cny').notNull(),
  amountMicroCny: money('amount_micro_cny').notNull(),
  status: text('status').notNull().default('pending'), // pending | credited | reversed
  createdAt: at('created_at').notNull().defaultNow(),
  /** credited 时对应的 credit_ledger.ref_id */
  releaseId: uuid('release_id'),
}, t => [index('commissions_inviter_idx').on(t.inviterId, t.status, t.createdAt), index('commissions_invitee_idx').on(t.inviteeId)])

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

/** 代理/渠道申请。通过后生成只属于申请人的兑换码，本人兑换才生效。 */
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
