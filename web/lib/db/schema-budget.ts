import { pgTable,uuid,text,integer,bigint,jsonb,timestamp,index } from 'drizzle-orm/pg-core'
import type { RouteSnapshot } from '../gateway/route-types'
import type { PriceSnapshot } from '../pricing/cny'
/** 预占不是资金流水。pending/review 均占用可用余额；结算和释放保留审计记录。 */
export const requestBudgets=pgTable('request_budgets',{
 requestId:uuid('request_id').primaryKey(),
 userId:uuid('user_id').notNull(),
 keyId:uuid('key_id').notNull(),
 checkId:uuid('check_id').notNull(),
 snapshot:jsonb('snapshot').$type<PriceSnapshot>().notNull(),
 route:jsonb('route').$type<RouteSnapshot>(), // 2B 绑定路径必填；旧隔离测试可为空
 maxInput:integer('max_input').notNull(),
 maxOutput:integer('max_output').notNull(),
 reservedMicroCny:bigint('reserved_micro_cny',{mode:'number'}).notNull(),
 actualMicroCny:bigint('actual_micro_cny',{mode:'number'}),
 status:text('status').notNull().default('pending'),
 reason:text('reason'),
 dispatchedAt:timestamp('dispatched_at',{withTimezone:true}), // 原子派发认领，不允许重复发送
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
 updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[index('request_budgets_user_status_idx').on(t.userId,t.status),index('request_budgets_key_status_idx').on(t.keyId,t.status)])
