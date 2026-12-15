/** 只在独立 CNY 测试库运行；模拟额度调整，不触发支付或上游请求。 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db, pingDb } from '../lib/db'
import { users, creditLedger, orders } from '../lib/db/schema'
import { appendLedger, getBalanceMicroCny, settlePayment } from '../lib/credits'
import { createPendingOrder } from '../lib/db/queries/orders'
import { cnyToMicro } from '../lib/money'
import { requireCnyDevDatabaseUrl } from '../lib/db/dev-url'

async function main() {
  requireCnyDevDatabaseUrl(process.env.YUNMENG_CNY_DEV_DATABASE_URL)
  assert.equal(await pingDb(), true)
  const id = randomUUID()
  const [user] = await db.insert(users).values({ email: `cny-verify-${id}@test.local` }).returning()
  try {
    assert.equal(await getBalanceMicroCny(user.id), 0)
    await appendLedger({ userId: user.id, deltaMicroCny: cnyToMicro('100'), type: 'adjustment', note: 'integration fixture' })
    await appendLedger({ userId: user.id, deltaMicroCny: -cnyToMicro('0.0235'), type: 'usage' })
    await appendLedger({ userId: user.id, deltaMicroCny: -cnyToMicro('0.1568'), type: 'usage' })
    await appendLedger({ userId: user.id, deltaMicroCny: -cnyToMicro('10'), type: 'adjustment' })
    assert.equal(await getBalanceMicroCny(user.id), 89819700)
    await Promise.all(Array.from({ length: 10 }, () => appendLedger({ userId: user.id, deltaMicroCny: -1, type: 'usage' })))
    assert.equal(await getBalanceMicroCny(user.id), 89819690)
    await assert.rejects(() => appendLedger({ userId: user.id, deltaMicroCny: 0, type: 'adjustment' }))
    await assert.rejects(() => appendLedger({ userId: user.id, deltaMicroCny: 0.1, type: 'adjustment' }))
    const order = await createPendingOrder({ userId: user.id, provider: 'test-only', externalId: id, amountFen: 2900 })
    assert.equal(order.currency, 'CNY')
    assert.equal(order.amountFen, 2900)
    assert.equal(order.creditsMicroCny, 29000000)
    await assert.rejects(() => settlePayment(id, 'nowpayments'), /禁用/)
    assert.equal(await getBalanceMicroCny(user.id), 89819690)
    const rows = await db.select().from(creditLedger).where(eq(creditLedger.userId, user.id))
    assert.equal(rows.length, 14)
    console.log('CNY 数据库验收通过：余额、微元精度、并发追加、订单单位、旧支付隔离')
  } finally {
    // 只清理本脚本新建的测试用户及关联数据，生产账本不得删除。
    await db.delete(orders).where(eq(orders.userId, user.id))
    await db.delete(creditLedger).where(eq(creditLedger.userId, user.id))
    await db.delete(users).where(eq(users.id, user.id))
  }
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
