/** 运营后台的用户查询。一次 SQL 把余额、消费、key 数都算出来,不要 N+1。 */
import { eq, ilike, or, sql } from 'drizzle-orm'
import { db } from '../index'
import { users, creditLedger, apiKeys, usageDaily } from '../schema'
import { displayName } from '../../auth/identity'
import { parseMemberNo } from '../../auth/member-no'
import { getBalanceMicroCny } from '../../credits'

export type OpsUserRow = {
  id: string
  email: string
  memberNo: string | null
  role: string
  priceTier: string
  status: string
  createdAt: Date
  balanceMicroCny: number
  toppedUpMicroCny: number
  spentMicroCny: number
  keyCount: number
  requests: number
  lastUsedAt: Date | null
}

export const OPS_USERS_PAGE_SIZE = 100

/** 按会员编号（整个编号，可带空格）、邮箱或用户名（一部分即可）查找；没填则不筛选。 */
function matching(q: string) {
  if (!q) return undefined
  const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%', no = parseMemberNo(q)
  return or(ilike(users.email, like), ilike(users.username, like), no ? eq(users.memberNo, no) : undefined)
}

/** 账号总数和其中的测试账号数（列表是分页的，不能拿当页行数当总数）。 */
export async function countUsersForOps(q = ''): Promise<{ total: number; test: number }> {
  const [row] = await db
    .select({
      total: sql<string>`count(*)`,
      test: sql<string>`count(*) filter (where ${users.email} like '%@test.local')`,
    })
    .from(users)
    .where(matching(q))
  return { total: Number(row.total), test: Number(row.test) }
}

/**
 * 用户列表，page 从 1 开始。
 *
 * 子查询里的列必须写成「表名.列名」：drizzle 的单表 select 会把 ${users.id} 渲染成不带表名的 "id"，
 * 在子查询里被当成 credit_ledger.id / api_keys.id，条件永远不成立，所有人的余额都会显示 0。
 */
export async function listUsersForOps(page = 1, pageSize = OPS_USERS_PAGE_SIZE, q = ''): Promise<OpsUserRow[]> {
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      username: users.username,
      memberNo: users.memberNo,
      role: users.role,
      priceTier: users.priceTier,
      status: users.status,
      createdAt: users.createdAt,
      balance: sql<string>`coalesce((select sum(l.delta_micro_cny) from credit_ledger l where l.user_id = users.id), 0)`,
      toppedUp: sql<string>`coalesce((select sum(l.delta_micro_cny) from credit_ledger l where l.user_id = users.id and l.delta_micro_cny > 0 and l.type not in ('commission','withdraw')), 0)`,
      spent: sql<string>`coalesce((select -sum(l.delta_micro_cny) from credit_ledger l where l.user_id = users.id and l.delta_micro_cny < 0 and l.type <> 'withdraw'), 0)`,
      keys: sql<string>`(select count(*) from api_keys k where k.user_id = users.id and k.status = 'active')`,
      requests: sql<string>`coalesce((select sum(d.requests) from usage_daily d where d.user_id = users.id), 0)`,
      lastUsed: sql<string | null>`(select max(k.last_used_at) from api_keys k where k.user_id = users.id)`,
    })
    .from(users)
    .where(matching(q))
    .orderBy(sql`${users.createdAt} desc, ${users.id}`)
    .limit(pageSize)
    .offset((page - 1) * pageSize)

  return rows.map((r) => ({
    id: r.id,
    email: displayName(r),
    memberNo: r.memberNo,
    role: r.role,
    priceTier: r.priceTier,
    status: r.status,
    createdAt: r.createdAt,
    balanceMicroCny: Number(r.balance),
    toppedUpMicroCny: Number(r.toppedUp),
    spentMicroCny: Number(r.spent),
    keyCount: Number(r.keys),
    requests: Number(r.requests),
    lastUsedAt: r.lastUsed ? new Date(r.lastUsed) : null,
  }))
}

/** 单个用户的完整画像,给详情页用 */
export async function getUserDetail(userId: string) {
  const [u] = await db.select().from(users).where(sql`${users.id} = ${userId}`).limit(1)
  if (!u) return null

  const [byModel, ledger, keys, daily, balance] = await Promise.all([
    db
      .select({
        model: usageDaily.model,
        requests: sql<string>`sum(${usageDaily.requests})`,
        input: sql<string>`sum(${usageDaily.inputTokens})`,
        output: sql<string>`sum(${usageDaily.outputTokens})`,
        cacheRead: sql<string>`sum(${usageDaily.cacheReadTokens})`,
        cacheWrite: sql<string>`sum(${usageDaily.cacheWriteTokens})`,
        revenue: sql<string>`sum(${usageDaily.revenueMicroCny})`,
        cost: sql<string>`sum(${usageDaily.costMicroCny})`,
      })
      .from(usageDaily)
      .where(sql`${usageDaily.userId} = ${userId}`)
      .groupBy(usageDaily.model)
      .orderBy(sql`sum(${usageDaily.revenueMicroCny}) desc`),
    db
      .select()
      .from(creditLedger)
      .where(sql`${creditLedger.userId} = ${userId}`)
      .orderBy(sql`${creditLedger.createdAt} desc`)
      .limit(50),
    db.select().from(apiKeys).where(sql`${apiKeys.userId} = ${userId}`).orderBy(sql`${apiKeys.createdAt} desc`),
    db
      .select({
        day: usageDaily.day,
        revenue: sql<string>`sum(${usageDaily.revenueMicroCny})`,
        requests: sql<string>`sum(${usageDaily.requests})`,
      })
      .from(usageDaily)
      .where(sql`${usageDaily.userId} = ${userId}`)
      .groupBy(usageDaily.day)
      .orderBy(sql`${usageDaily.day} desc`)
      .limit(30),
    getBalanceMicroCny(userId), // 全部流水求和；ledger 只取最近 50 条，不能拿来算余额
  ])

  const n = (v: unknown) => Number(v ?? 0)
  return {
    user: u,
    byModel: byModel.map((r) => ({
      model: r.model,
      requests: n(r.requests),
      input: n(r.input),
      output: n(r.output),
      cacheRead: n(r.cacheRead),
      cacheWrite: n(r.cacheWrite),
      revenue: n(r.revenue),
      cost: n(r.cost),
    })),
    balance,
    ledger,
    keys,
    daily: daily.map((d) => ({ day: d.day, revenue: n(d.revenue), requests: n(d.requests) })),
  }
}
