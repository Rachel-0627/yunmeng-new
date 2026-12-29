/**
 * 会员价格与邀请佣金验收（零外网，直接走真实账本）。
 * 覆盖：按每规格会员价扣费与保底；佣金=可分配利润×该规格比例，按邀请人当时等级；GPT 超长请求按真实成本；
 *      只算自己充值的部分；没有佣金的写明原因；退款与少出不多返；企业合作邀请人不返；
 *      每月 8 日结算（北京时间、不提前、不重复、补跑）；10 位有效好友、暂停、可疑、作弊；
 *      补退：未结算直接去掉、已发放从下次扣、不够顺延、部分退、防重复；提现；申请兑换与改等级；总开关。
 * 运行：tsx --conditions=react-server ops/verify-partner-db.ts
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { and, eq, inArray, or } from 'drizzle-orm'
process.env.YUNMENG_REFERRAL = 'on'
process.env.AUTH_SECRET ??= 'ci-fixture-not-for-production-1234567890'

async function main() {
  const { db } = await import('../lib/db')
  const S = await import('../lib/db/schema')
  const T = await import('../lib/pricing/tiers')
  const { listTierRows, pricesForTier } = await import('../lib/pricing/tier-view')
  const { saveCnyDraft } = await import('../lib/pricing/cny-store')
  const { reserveMockBudget } = await import('../lib/gateway/budget')
  const { recordCnyUsage } = await import('../lib/gateway/meter')
  const U = await import('../lib/billing/unit')
  const { getBalanceMicroCny } = await import('../lib/credits')
  const C = await import('../lib/partner/commission')
  const I = await import('../lib/partner/invite')
  const W = await import('../lib/partner/withdraw')
  const A = await import('../lib/partner/apply')
  const P = await import('../lib/partner/settle')
  const R = await import('../lib/partner/refund')
  const M = await import('../lib/partner/month')
  const Q = await import('../lib/db/queries/ops-partner')

  // ── 会员价：不高于标准价、不低于进货价；没导入按标准价，没有企业价按高级价 ──
  const rate = { standard: '1', agent: '0.8', channel: '0.7', standardBps: 1000, agentBps: 2000 }
  assert.equal(T.tierRate('1', '0.5', rate, 'standard'), '1.000000'); assert.equal(T.tierRate('1', '0.5', rate, 'agent'), '0.800000'); assert.equal(T.tierRate('1', '0.5', rate, 'channel'), '0.700000')
  assert.equal(T.tierRate('1', '0.75', rate, 'channel'), '0.750000'); assert.equal(T.tierRate('1', '1.2', rate, 'agent'), '1.000000'); assert.equal(T.tierRate('0.6', '0.5', rate, 'agent'), '0.600000')
  assert.equal(T.tierRate('1', '0.5', undefined, 'agent'), '1.000000'); assert.equal(T.tierRate('1', '0.5', { ...rate, channel: null }, 'channel'), '0.800000')
  // ── 佣金公式：设计文档的例子，claude-fable-5-2 输入 100 万 token ──
  const doc = [{ item: 'input', qty: 1_000_000, revenue: 23_070_000, cost: 9_600_000 }]
  assert.equal(C.commissionLines(doc, 300, () => 1400).amount, 1_788_906); assert.equal(C.commissionLines(doc, 300, () => 2300).amount, 2_938_917)
  assert.equal(C.commissionLines([{ item: 'a', qty: 1, revenue: 100, cost: 0 }, { item: 'b', qty: 1, revenue: 100, cost: 150 }], 0, () => 9000).amount, 50) // 不超过整笔利润
  // ── 结算日期：北京时间 ──
  assert.equal(M.monthOf(new Date('2026-12-31T16:00:00Z')), '2027-01'); assert.equal(M.duePeriod(new Date('2027-01-07T15:59:59Z')), '2026-11'); assert.equal(M.duePeriod(new Date('2027-01-07T16:00:00Z')), '2026-12')
  assert.equal(M.payDate('2026-12').toISOString(), '2027-01-07T16:00:00.000Z'); assert.equal(M.nextPayDate('2026-10', new Date('2026-12-20T00:00:00Z')).toISOString(), '2027-01-07T16:00:00.000Z'); assert.equal(M.shiftMonth('2026-01', -1), '2025-12')

  const id = randomUUID(), group = 'fixture-' + id, unitId = 'unit-' + id
  const uids: string[] = []
  const mk = async (name: string, more: Partial<typeof S.users.$inferInsert> = {}) => { const [u] = await db.insert(S.users).values({ email: name + '-' + id + '@test.local', ...more }).returning(); uids.push(u.id); return u }
  const add = (userId: string, yuan: number, type: string) => db.insert(S.creditLedger).values({ userId, deltaMicroCny: yuan * 1_000_000, type })
  const old = new Date(Date.now() - 86400_000)
  const coms = (inviteeId: string) => db.select().from(S.commissions).where(eq(S.commissions.inviteeId, inviteeId))
  const [model] = await db.insert(S.models).values({ modelId: id, upstreamId: id, displayName: id, productGroup: 'unassigned', contextWindow: 1_000_000, listInput: 0, listOutput: 0, listCacheRead: 0, listCacheWrite: 0, upstreamCny: {} }).returning()
  await db.insert(S.productGroupSettings).values({ groupId: group, ratio: 1, status: 'pending' })
  try {
    const admin = await mk('admin', { role: 'admin' }), a = await mk('a'), b = await mk('b', { invitedBy: a.id }), c = await mk('c', { invitedBy: b.id })
    const agent = await mk('agent', { priceTier: 'agent' }), channel = await mk('channel', { priceTier: 'channel' })
    // 输入：标准 10、高级 8、企业 7，进货 5；佣金比例 10% / 20%。10 万 token 收 ¥1，利润 ¥0.47
    const prices = { input: '10', output: '50', cacheRead: null, cacheWrite: null }, cost = { input: '5', output: '45', cacheRead: null, cacheWrite: null }
    await saveCnyDraft({ modelRowId: model.id, expectedVersion: 0, prices, maxPromptTokens: 1_000_000, changedBy: 'fixture' })
    const [check] = await db.insert(S.modelPublishChecks).values({ modelRowId: model.id, priceVersion: 1, productGroup: group, upstreamModel: id, upstreamGroup: 'mock', channelId: 1, costs: cost, prices, maxPromptTokens: 1_000_000, contextWindow: 1_000_000, evidence: 'mock fixture', actorId: admin.id, status: 'mock_approved', expiresAt: new Date(Date.now() + 600_000), approvedAt: new Date() }).returning()
    const put = (modelId: string, variant: string, r: typeof rate) => db.insert(S.memberPrices).values({ modelId, variant, ...r, actorId: admin.id })
    await put(id, 'input', { standard: '10', agent: '8', channel: '7', standardBps: 1000, agentBps: 2000 })
    const keys = new Map<string, string>()
    const spend = async (userId: string, input: number, output = 1) => {
      if (!keys.has(userId)) keys.set(userId, (await db.insert(S.apiKeys).values({ userId, name: 'f', keyHash: randomUUID(), productGroup: group }).returning())[0].id)
      const requestId = randomUUID(), keyId = keys.get(userId)!
      const { budget } = await reserveMockBudget({ requestId, userId, keyId, checkId: check.id, maxInput: input, maxOutput: output })
      const run = () => recordCnyUsage({ requestId, userId, keyId, requestedModel: id, snapshot: budget.snapshot, requireBudget: true }, { input, output: 0, cacheRead: 0, cacheWrite: 0 })
      const r = await run(); assert.equal((await run()).applied, false) // 重复结算不重复返佣
      return { ...r, requestId, budget }
    }

    // ── 按档位扣费（Token）──
    for (const u of [a, b, c, agent, channel]) await add(u.id, 100, 'topup')
    assert.equal((await spend(a.id, 100_000)).revenueMicroCny, 1_000_000)
    const ag = await spend(agent.id, 100_000)
    assert.equal(ag.revenueMicroCny, 800_000); assert.equal(ag.budget.snapshot.tier, 'agent'); assert.equal(Number(ag.budget.snapshot.standard?.input), 10); assert.equal(ag.budget.snapshot.prices.output, '50.000000') // 输出没导入会员价，按标准价
    assert.equal((await spend(channel.id, 100_000)).revenueMicroCny, 700_000)

    // ── A→B→C：B、C 都付标准价；A 只赚 B，B 只赚 C。利润 = 1 − 0.5 − 0.03 = 0.47，标准会员 10% ──
    assert.equal((await spend(b.id, 100_000)).revenueMicroCny, 1_000_000); assert.equal((await spend(c.id, 200_000)).revenueMicroCny, 2_000_000)
    let [x] = await coms(b.id); assert.equal(x.inviterId, a.id); assert.equal(x.amountMicroCny, 47_000); assert.deepEqual([x.costMicroCny, x.feeMicroCny, x.feeBps, x.inviterTier, x.status], [500_000, 30_000, 300, 'standard', 'pending'])
    assert.deepEqual(x.lines, [{ item: 'input', qty: 100_000, revenue: 1_000_000, cost: 500_000, fee: 30_000, bps: 1000, amount: 47_000 }])
    ;[x] = await coms(c.id); assert.equal(x.inviterId, b.id); assert.equal(x.amountMicroCny, 94_000)
    assert.equal((await db.select().from(S.commissions).where(eq(S.commissions.inviterId, a.id))).length, 1)

    // ── 只算自己充值的钱：充 1 元、送 9 元，消费 2 元，只有 1 元算；之后花的是赠送，写明原因 ──
    const gift = await mk('gift', { invitedBy: a.id }); await add(gift.id, 1, 'topup'); await add(gift.id, 9, 'adjustment')
    await spend(gift.id, 200_000); [x] = await coms(gift.id); assert.equal(x.amountMicroCny, 47_000); assert.equal(x.paidMicroCny, 1_000_000)
    const g2 = await spend(gift.id, 200_000); x = (await coms(gift.id)).find(r => r.requestId === g2.requestId)!; assert.deepEqual([x.amountMicroCny, x.status, x.reason], [0, 'none', 'gift'])

    // ── 企业合作邀请的、已判作弊的、好友自己是会员价的：不返，都有原因 ──
    const byChannel = await mk('bych', { invitedBy: channel.id }), bad = await mk('bad', { invitedBy: a.id, referralStatus: 'blocked' }), vip = await mk('vip', { invitedBy: a.id, priceTier: 'channel' })
    for (const [u, reason] of [[byChannel, 'inviter_channel'], [bad, 'cheat'], [vip, 'payer_tier']] as const) { await add(u.id, 10, 'topup'); await spend(u.id, 100_000); const [r] = await coms(u.id); assert.deepEqual([r.amountMicroCny, r.status, r.reason], [0, 'none', reason]) }

    // ── 按张：少出按实际收费算；全额退款没有佣金 ──
    await db.insert(S.unitModels).values({ modelId: unitId, kind: 'image', unit: 'image', prices: { 标准: '0.2' }, costs: { 标准: '0.03' }, status: 'live', actorId: admin.id, upstream: { provider: 'x', origin: 'https://x.test', upstreamModel: 'x', credentialRef: 'YUNMENG_ROUTE_KEY_X', authStyle: 'bearer' } })
    await put(unitId, '标准', { standard: '0.2', agent: '0.16', channel: '0.14', standardBps: 1000, agentBps: 2000 })
    const hold = async (userId: string, units: number) => { const requestId = randomUUID(); const h = await U.holdUnits({ requestId, userId, keyId: randomUUID(), modelId: unitId, version: 1, variant: '标准', units }); return { requestId, ...h } }
    const ah = await hold(agent.id, 1); assert.equal(ah.amount, 160_000); assert.equal((await U.findCharge(ah.requestId))!.priceTier, 'agent'); assert.equal((await hold(channel.id, 1)).amount, 140_000)
    const h1 = await hold(b.id, 4); assert.equal(h1.amount, 800_000)
    await U.settleUnits(h1.requestId, 3); await U.settleUnits(h1.requestId, 3)
    const unitCom = (await coms(b.id)).find(r => r.requestId === h1.requestId)!; assert.equal(unitCom.revenueMicroCny, 600_000); assert.equal(unitCom.amountMicroCny, 49_200) // (0.6 − 0.09 − 0.018) × 10%
    const h2 = await hold(b.id, 1); await U.refundUnits(h2.requestId, '上游拒绝'); assert.equal((await coms(b.id)).find(r => r.requestId === h2.requestId)!.reason, 'failed')
    const h3 = await hold(b.id, 1); await U.settleUnits(h3.requestId, 1, { revenueMicroCny: 100_000 }); assert.equal((await coms(b.id)).find(r => r.requestId === h3.requestId)!.amountMicroCny, 6_700)
    assert.equal((await U.listUnitPrices('agent')).find(r => r.modelId === unitId)!.prices['标准'], '0.160000')
    assert.equal((await U.unitPricesFor({ modelId: unitId, prices: { 标准: '0.2' }, costs: { 标准: '0.03' } }, 'channel'))['标准'], '0.140000')
    assert.equal((await pricesForTier([], [{ modelId: unitId, displayName: '', kind: 'image', unit: 'image', prices: { 标准: '0.2' } }], 'channel'))[1][0].prices['标准'], '0.140000')
    const tierRow = (await listTierRows()).find(r => r.modelId === unitId)!; assert.equal(tierRow.agent, '0.160000'); assert.equal(tierRow.member?.agentBps, 2000)

    // ── 每月结算：时间往前拨，只结算上个月及以前 ──
    const now = new Date(), month = M.monthOf(now), P1 = M.shiftMonth(month, -1), P0 = M.shiftMonth(month, -2)
    const toMonth = (inviterId: string, period: string) => db.update(S.commissions).set({ period }).where(and(eq(S.commissions.inviterId, inviterId), eq(S.commissions.status, 'pending'), eq(S.commissions.period, month)))
    assert.equal(await P.settleInviter(b.id, P1), null) // 本月的不提前发
    // 标准会员：有效好友不够先留着；差一点点不算
    const c2 = await mk('c2', { invitedBy: b.id }), c3 = await mk('c3', { invitedBy: b.id })
    await spend(c.id, 800_000); for (const u of [c2, c3]) await add(u.id, 100, 'topup')
    await spend(c2.id, 1_000_000); await spend(c3.id, 999_999)
    for (let i = 4; i <= 10; i++) { const u = await mk('c' + i, { invitedBy: b.id }); await add(u.id, 100, 'topup'); await spend(u.id, 1_000_000) }
    assert.equal(C.UNLOCK_INVITEES, 10)
    await toMonth(b.id, P0); assert.equal((await C.inviteesOf(b.id)).filter(i => i.valid).length, 9)
    let row = (await P.settleInviter(b.id, P0))!; assert.deepEqual([row.paidMicroCny, row.heldReason], [0, 'locked']); assert.equal(row.heldMicroCny, (await P.pendingOf(b.id, null)).ok)
    await spend(c3.id, 100_000)
    assert.equal(await P.settleInviter(b.id, P0), null) // 满足条件后也要等下一个结算日
    const before = await getBalanceMicroCny(b.id), locked = await P.pendingOf(b.id, P1), all = await P.pendingOf(b.id, null)
    assert.equal(all.ok - locked.ok, 47_000)
    const race = await Promise.all([P.settleInviter(b.id, P1), P.settleInviter(b.id, P1), P.settleInviter(b.id, P1)])
    assert.equal(race.filter(Boolean).length, 1); assert.equal(race.find(Boolean)!.paidMicroCny, locked.ok); assert.equal(await getBalanceMicroCny(b.id) - before, locked.ok)
    assert.equal((await P.pendingOf(b.id, null)).ok, 47_000) // 本月产生的那笔还在累计
    const sum = await P.commissionSummary(b.id); assert.equal(sum.monthTotal, 47_000); assert.equal(sum.last!.paidMicroCny, locked.ok)

    // ── 高级会员：比例更高、不用解锁；暂停后不发，恢复后下个月一起发 ──
    const d = await mk('d', { invitedBy: agent.id }); await add(d.id, 1000, 'topup')
    const spends = []; for (let i = 0; i < 4; i++) spends.push(await spend(d.id, 1_000_000)) // 每笔收 ¥10，利润 4.7，佣金 0.94
    assert.equal((await coms(d.id))[0].amountMicroCny, 940_000)
    await toMonth(agent.id, P0)
    await assert.rejects(() => A.setCommissionPaused(agent.id, true, agent.id), /未授权/); await A.setCommissionPaused(agent.id, true, admin.id)
    row = (await P.settleInviter(agent.id, P0))!; assert.deepEqual([row.paidMicroCny, row.heldMicroCny, row.heldReason], [0, 3_760_000, 'paused'])
    await A.setCommissionPaused(agent.id, false, admin.id)
    // 月中升级：之后的按新比例，之前的不变
    await spend(d.id, 1_000_000); await db.update(S.users).set({ priceTier: 'standard' }).where(eq(S.users.id, agent.id)); await spend(d.id, 1_000_000); await db.update(S.users).set({ priceTier: 'agent' }).where(eq(S.users.id, agent.id))
    assert.deepEqual((await coms(d.id)).filter(r => r.period === month).map(r => r.amountMicroCny).sort(), [470_000, 940_000]); await toMonth(agent.id, P1)

    // ── 补退：还没结算的直接去掉（先退一半，再退完） ──
    const [s0, s1r] = spends, refund = async (requestId: string, yuan: number, reason = '上游多算了用量') => { const p = await R.previewRefund(requestId, yuan * 1_000_000); return { p, r: await R.createRefund({ requestId, amountMicroCny: yuan * 1_000_000, expectedRefunded: p.refundedMicroCny, reason, actorId: admin.id }) } }
    const dBal = await getBalanceMicroCny(d.id)
    await assert.rejects(() => R.createRefund({ requestId: s0.requestId, amountMicroCny: 1, expectedRefunded: 0, reason: 'x', actorId: agent.id }), /未授权/); await assert.rejects(() => refund(s0.requestId, 1, ' '), /为什么/); await assert.rejects(() => refund(s0.requestId, 11), /最多/)
    const half = await refund(s0.requestId, 5); assert.deepEqual([half.p.mode, half.p.clawbackMicroCny, half.r.clawbackMode, half.r.clawbackLeftMicroCny], ['direct', 470_000, 'direct', 0]); assert.equal(await getBalanceMicroCny(d.id) - dBal, 5_000_000)
    await assert.rejects(() => R.createRefund({ requestId: s0.requestId, amountMicroCny: 1_000_000, expectedRefunded: 0, reason: 'x', actorId: admin.id }), /刚刚有过/) // 连点
    await refund(s0.requestId, 5); await assert.rejects(() => refund(s0.requestId, 1), /全部退过/)
    const both = await Promise.allSettled([1, 2].map(() => R.createRefund({ requestId: s1r.requestId, amountMicroCny: 6_000_000, expectedRefunded: 0, reason: 'x', actorId: admin.id }))); assert.equal(both.filter(r => r.status === 'fulfilled').length, 1)
    x = (await coms(d.id)).find(r => r.requestId === s0.requestId)!; assert.deepEqual([x.status, x.reason, x.reversedMicroCny], ['reversed', 'refund', 940_000])
    assert.equal((await P.pendingOf(agent.id, null)).ok, 5_170_000 - 940_000 - 564_000)
    row = (await P.settleInviter(agent.id, P1))!; assert.equal(row.paidMicroCny, 3_666_000)

    // ── 补退：已经发放的，从以后的结算扣，不够顺延，不动余额 ──
    const aBal = await getBalanceMicroCny(agent.id), late = await refund(spends[2].requestId, 10); assert.deepEqual([late.p.mode, late.r.clawbackLeftMicroCny], ['next', 940_000]); await refund(spends[3].requestId, 5)
    assert.equal(await getBalanceMicroCny(agent.id), aBal); assert.equal(await P.debtOf(agent.id), 1_410_000)
    await spend(d.id, 1_000_000); row = (await P.settleInviter(agent.id, month))!; assert.deepEqual([row.grossMicroCny, row.clawbackMicroCny, row.paidMicroCny], [940_000, 940_000, 0]); assert.equal(await P.debtOf(agent.id), 470_000)
    const next = M.shiftMonth(month, 1); await spend(d.id, 1_000_000); row = (await P.settleInviter(agent.id, next))!; assert.deepEqual([row.clawbackMicroCny, row.paidMicroCny], [470_000, 470_000]); assert.equal(await getBalanceMicroCny(agent.id) - aBal, 470_000); assert.equal(await P.debtOf(agent.id), 0)
    const unitRefund = await R.previewRefund(h1.requestId, 600_000); assert.equal(unitRefund.clawbackMicroCny, 49_200); await assert.rejects(() => R.previewRefund(h2.requestId, 1), /没有扣过钱/)
    const history = await Q.refundHistory(); assert.ok(history.some(h => h.r.id === late.r.id && h.charge?.model === id))

    // ── 同网络标记：不发、留着；确认后发；作弊则取消且不能再改 ──
    const ip = I.ipDigest('203.0.113.9')!; assert.equal(I.ipDigest('unknown'), null); assert.ok(!ip.includes('203'))
    await db.update(S.users).set({ ipHash: ip }).where(eq(S.users.id, agent.id))
    assert.equal(await I.looksSelfInvited({ id: agent.id, ipHash: ip }, ip), true); assert.equal(await I.looksSelfInvited({ id: agent.id, ipHash: ip }, I.ipDigest('203.0.113.10')), false); assert.equal(await I.looksSelfInvited({ id: agent.id, ipHash: ip }, null), false)
    const f = await mk('f', { invitedBy: agent.id, referralStatus: 'flagged' }); await add(f.id, 100, 'topup'); await spend(f.id, 100_000); await spend(d.id, 1_000_000)
    const [n2, n3, n4] = [2, 3, 4].map(n => M.shiftMonth(month, n))
    row = (await P.settleInviter(agent.id, n2))!; assert.deepEqual([row.paidMicroCny, row.heldMicroCny, row.heldReason], [940_000, 94_000, 'flagged'])
    await assert.rejects(() => I.reviewReferral(f.id, true, agent.id), /未授权/)
    await I.reviewReferral(f.id, true, admin.id); assert.equal((await P.settleInviter(agent.id, n3))!.paidMicroCny, 94_000)
    await spend(f.id, 100_000); assert.equal(await I.reviewReferral(f.id, false, admin.id), 1); assert.equal(await P.settleInviter(agent.id, n4), null); await assert.rejects(() => I.reviewReferral(f.id, true, admin.id), /不能再改/)

    // ── 后台五页查询与整月自动结算 ──
    const e1 = await mk('e1', { priceTier: 'agent' }), e2 = await mk('e2', { invitedBy: e1.id }); await add(e2.id, 100, 'topup'); await spend(e2.id, 1_000_000)
    const board = await Q.settlementBoard(now), mine = board.rows.find(r => r.p.id === e1.id)!; assert.deepEqual([mine.fresh, mine.pay, mine.reason], [940_000, 940_000, null])
    const list = await Q.commissionBoard({ inviterId: agent.id, q: '' }, 1); assert.ok(list.rows.length > 5 && list.rows.every(r => r.detail)); assert.equal((await Q.memberBoard('e1-' + id, 'agent', 1)).rows.length, 1)
    const payday = M.payDate(month); assert.equal((await P.settleDue(new Date(payday.getTime() - 1))).period, P1); assert.equal(await getBalanceMicroCny(e1.id), 0)
    const due = await P.settleDue(payday); assert.equal(due.period, month); assert.equal(await getBalanceMicroCny(e1.id), 940_000); assert.equal((await P.settleDue(payday)).people, 0); assert.equal(await getBalanceMicroCny(e1.id), 940_000)

    // ── 提现 ──
    const form = { method: 'alipay', account: 'a@b.c', payee: '张三' }
    const own = await W.withdrawable(agent.id); assert.equal(own, 5_170_000)
    await assert.rejects(() => W.requestWithdrawal(agent.id, { ...form, amountYuan: '8' }), /最少/)
    await assert.rejects(() => W.requestWithdrawal(agent.id, { ...form, amountYuan: '60' }), /超过可提现/) // 余额够 60，但佣金只有 5.17
    await add(agent.id, 100, 'commission'); assert.equal(await W.withdrawable(agent.id), 105_170_000)
    const bal = await getBalanceMicroCny(agent.id)
    const tries = await Promise.allSettled(Array.from({ length: 3 }, () => W.requestWithdrawal(agent.id, { ...form, amountYuan: '60' })))
    assert.equal(tries.filter(t => t.status === 'fulfilled').length, 1); assert.equal(await getBalanceMicroCny(agent.id), bal - 60_000_000); assert.equal(await W.withdrawable(agent.id), 45_170_000)
    let [w] = await W.listMyWithdrawals(agent.id)
    await assert.rejects(() => W.decideWithdrawal(w.id, true, '', agent.id), /未授权/); await assert.rejects(() => W.decideWithdrawal(w.id, false, ' ', admin.id), /原因/)
    await W.decideWithdrawal(w.id, false, '账号不对', admin.id); await assert.rejects(() => W.decideWithdrawal(w.id, true, '', admin.id), /已处理/)
    assert.equal(await getBalanceMicroCny(agent.id), bal); assert.equal(await W.withdrawable(agent.id), 105_170_000)
    await W.requestWithdrawal(agent.id, { ...form, amountYuan: '100.5' }); [w] = await W.listMyWithdrawals(agent.id); await W.decideWithdrawal(w.id, true, '', admin.id)
    assert.equal(await getBalanceMicroCny(agent.id), bal - 100_500_000)
    // 佣金花掉后就不能再提：余额不足时以余额为准
    const s1 = await mk('s1'); await add(s1.id, 60, 'commission'); await add(s1.id, -30, 'usage'); assert.equal(await W.withdrawable(s1.id), 30_000_000)

    // ── 申请与兑换 ──
    const apply = { tier: 'agent', contact: 'wx', detail: '朋友圈客户' }
    await assert.rejects(() => A.submitApplication(b.id, apply), /邀请注册/)
    const app = await A.submitApplication(s1.id, apply); await assert.rejects(() => A.submitApplication(s1.id, apply), /审核/)
    await assert.rejects(() => A.decideApplication(app.id, true, '', s1.id), /未授权/)
    const ok = await A.decideApplication(app.id, true, '', admin.id); const code = A.displayCode(ok.code!)
    await assert.rejects(() => A.redeemTierCode(a.id, code), /无效/); await assert.rejects(() => A.redeemTierCode(b.id, code), /无效/); await assert.rejects(() => A.redeemTierCode(s1.id, 'YM-1'), /无效/)
    assert.equal(await A.redeemTierCode(s1.id, code.toLowerCase()), 'agent'); await assert.rejects(() => A.redeemTierCode(s1.id, code), /无效/)
    assert.equal((await db.select().from(S.users).where(eq(S.users.id, s1.id)))[0].priceTier, 'agent')
    await assert.rejects(() => A.submitApplication(s1.id, apply), /已经是高级会员/)
    // 过期的码不能用，可以重新申请
    const up = await A.decideApplication((await A.submitApplication(s1.id, { ...apply, tier: 'channel' })).id, true, '', admin.id)
    await db.update(S.tierApplications).set({ codeExpiresAt: old }).where(eq(S.tierApplications.id, up.id))
    await assert.rejects(() => A.redeemTierCode(s1.id, up.code!), /过期/); await A.submitApplication(s1.id, { ...apply, tier: 'channel' })
    await assert.rejects(() => A.setTier(s1.id, 'standard', a.id), /未授权/); await A.setTier(s1.id, 'standard', admin.id); await assert.rejects(() => A.setTier(s1.id, 'standard', admin.id), /已经是/)
    await A.setTier(c.id, 'channel', admin.id); const [cNow] = await db.select().from(S.users).where(eq(S.users.id, c.id)); assert.equal(cNow.priceTier, 'channel'); assert.ok(cNow.tierSince); await A.setTier(c.id, 'standard', admin.id) // 受邀用户也能由管理员设

    // 直接设为高级会员：不用申请；同级申请一起结束，企业合作的申请留着
    await A.setTier(c.id, 'agent', admin.id); assert.equal((await db.select().from(S.users).where(eq(S.users.id, c.id)))[0].priceTier, 'agent'); await assert.rejects(() => A.setTier(c.id, 'agent', admin.id), /已经是/); await A.setTier(c.id, 'standard', admin.id)
    const s9 = await mk('s9'), appOf = async () => (await A.latestApplication(s9.id))!.status
    await A.submitApplication(s9.id, { ...apply, tier: 'agent' }); await A.setTier(s9.id, 'agent', admin.id); assert.equal(await appOf(), 'redeemed')
    await A.submitApplication(s9.id, { ...apply, tier: 'channel' }); await A.setTier(s9.id, 'standard', admin.id); await A.setTier(s9.id, 'agent', admin.id); assert.equal(await appOf(), 'pending')
    await A.setTier(s9.id, 'channel', admin.id); assert.equal(await appOf(), 'redeemed'); await A.setTier(s9.id, 'standard', admin.id)

    // ── 邀请码 ──
    const [ic, ic2] = await Promise.all([I.ensureInviteCode(a), I.ensureInviteCode(a)]); assert.equal(ic, ic2)
    assert.equal((await I.findInviter(ic.toLowerCase()))!.id, a.id); assert.equal(await I.findInviter('zzzzzzzz'), null); assert.equal(await I.findInviter(await I.ensureInviteCode(channel)), null)

    // ── 总开关关闭：都按标准价，不返佣 ──
    process.env.YUNMENG_REFERRAL = 'off'
    const n = (await coms(b.id)).length
    assert.equal((await spend(agent.id, 100_000)).revenueMicroCny, 1_000_000); await spend(b.id, 100_000); assert.equal((await coms(b.id)).length, n); assert.equal(await I.findInviter(ic), null)
    console.log('会员价扣费、利润比例佣金、充值口径、每月结算、暂停与解锁、补退收回、防自邀、提现、申请兑换与总开关通过')
  } finally {
    await db.delete(S.commissions).where(or(inArray(S.commissions.inviteeId, uids), inArray(S.commissions.inviterId, uids)))
    await db.delete(S.settlementRuns); await db.delete(S.commissionSettlements).where(inArray(S.commissionSettlements.inviterId, uids)); await db.delete(S.chargeRefunds).where(inArray(S.chargeRefunds.userId, uids)); await db.delete(S.memberPrices).where(inArray(S.memberPrices.modelId, [id, unitId]))
    for (const t of [S.withdrawals, S.tierApplications, S.requestBudgets, S.usageCharges, S.unitCharges, S.usageDaily, S.creditLedger, S.apiKeys]) await db.delete(t).where(inArray(t.userId, uids))
    await db.delete(S.unitModels).where(eq(S.unitModels.modelId, unitId))
    await db.delete(S.modelPublishChecks).where(eq(S.modelPublishChecks.modelRowId, model.id)); await db.delete(S.modelPriceHistory).where(eq(S.modelPriceHistory.modelRowId, model.id)); await db.delete(S.models).where(eq(S.models.id, model.id))
    await db.delete(S.productGroupSettings).where(eq(S.productGroupSettings.groupId, group)); await db.delete(S.users).where(inArray(S.users.id, uids))
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
