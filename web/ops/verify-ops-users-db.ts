/** 运营后台用户页：列表余额/消费/Key/请求数正确、分页不漏人、详情余额含 50 条以前的流水、会员编号生成与查找。运行：tsx ops/verify-ops-users-db.ts */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import { users, creditLedger, apiKeys, usageDaily } from '../lib/db/schema'
import { ensureMemberNo, formatMemberNo, parseMemberNo } from '../lib/auth/member-no'
import { countUsersForOps, getUserDetail, listUsersForOps, type OpsUserRow } from '../lib/db/queries/ops-users'

async function main() {
  const s = randomUUID().slice(0, 8)
  const before = await countUsersForOps()
  const [a, b, c] = await db.insert(users).values(['a', 'b', 'c'].map((n) => ({ email: `ops-users-${n}-${s}@test.local` }))).returning()
  const ids = [a.id, b.id, c.id]
  try {
    // a：充 ¥10，再消费 60 笔 ¥0.05（超过详情页显示的 50 条）；b：只充 ¥2；c：什么都没有
    const t0 = Date.now() - 3_600_000
    await db.insert(creditLedger).values([
      { userId: a.id, deltaMicroCny: 10_000_000, type: 'adjustment', createdAt: new Date(t0) },
      ...Array.from({ length: 60 }, (_, i) => ({ userId: a.id, deltaMicroCny: -50_000, type: 'usage', createdAt: new Date(t0 + (i + 1) * 1000) })),
      { userId: b.id, deltaMicroCny: 2_000_000, type: 'topup' },
    ])
    const used = new Date('2026-12-20T08:00:00Z')
    await db.insert(apiKeys).values([
      { userId: a.id, name: 'on', productGroup: 'claude', keyHash: 'ops-users-1-' + s, lastUsedAt: used },
      { userId: a.id, name: 'off', productGroup: 'claude', keyHash: 'ops-users-2-' + s, status: 'disabled' },
    ])
    await db.insert(usageDaily).values({ userId: a.id, day: '2026-12-20', model: 'test-model', requests: 60 } as typeof usageDaily.$inferInsert)

    const count = await countUsersForOps()
    assert.equal(count.total, before.total + 3); assert.equal(count.test, before.test + 3)

    // 每页 2 人翻完全部：不重不漏
    const all: OpsUserRow[] = []
    for (let p = 1; p <= Math.ceil(count.total / 2); p++) all.push(...(await listUsersForOps(p, 2)))
    assert.equal(all.length, count.total); assert.equal(new Set(all.map((u) => u.id)).size, count.total)

    const pick = (id: string) => {
      const u = all.find((r) => r.id === id)!
      return [u.balanceMicroCny, u.toppedUpMicroCny, u.spentMicroCny, u.keyCount, u.requests, u.lastUsedAt?.getTime() ?? null]
    }
    assert.deepEqual(pick(a.id), [7_000_000, 10_000_000, 3_000_000, 1, 60, used.getTime()])
    assert.deepEqual(pick(b.id), [2_000_000, 2_000_000, 0, 0, 0, null])
    assert.deepEqual(pick(c.id), [0, 0, 0, 0, 0, null])

    assert.equal(all.find((r) => r.id === a.id)!.priceTier, 'standard')
    const detail = await getUserDetail(a.id)
    assert.equal(detail!.ledger.length, 50); assert.equal(detail!.balance, 7_000_000)
    // 会员编号：并发生成只有一个结果，再次调用不变；可带空格查找，通配符按普通字符处理
    const nos = await Promise.all(Array.from({ length: 5 }, () => ensureMemberNo(a)))
    assert.match(nos[0], /^[1-9]\d{7}$/); assert.equal(new Set(nos).size, 1); assert.equal(await ensureMemberNo(a), nos[0])
    assert.notEqual(await ensureMemberNo(b), nos[0])
    assert.equal(parseMemberNo(formatMemberNo(nos[0])), nos[0]); assert.equal(parseMemberNo('1234567'), null); assert.equal(parseMemberNo('1234567a'), null)
    const find = async (q: string) => { const r = await listUsersForOps(1, 100, q); assert.equal((await countUsersForOps(q)).total, r.length); return r.map((u) => u.id) }
    assert.deepEqual(await find(formatMemberNo(nos[0])), [a.id])
    assert.deepEqual(await find(`OPS-USERS-B-${s}`), [b.id])
    assert.equal((await find(`-${s}@`)).length, 3)
    assert.deepEqual(await find(`ops_users_a_${s}`), []); assert.deepEqual(await find(`ops%${s}`), [])
    console.log('运营后台用户页：列表数字、分页、详情余额、会员编号与查找 通过')
  } finally {
    await db.delete(usageDaily).where(inArray(usageDaily.userId, ids))
    await db.delete(apiKeys).where(inArray(apiKeys.userId, ids))
    await db.delete(creditLedger).where(inArray(creditLedger.userId, ids))
    await db.delete(users).where(inArray(users.id, ids))
  }
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
