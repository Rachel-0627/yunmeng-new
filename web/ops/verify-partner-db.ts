/**
 * 三档价格与邀请返佣验收（零外网，直接走真实账本）。
 * 覆盖：三档价格公式与不亏本；代理/渠道按自己的价扣费；被邀请人付标准价、差价只给直接邀请人；
 *      只算自己充值的部分；退款与少出不多返；渠道邀请人不返；3 个有效好友解锁、代理免解锁；7 天冻结；
 *      并发入账只入一次；同网络标记与作弊取消；提现锁定、驳回、并发、充值不可提；申请兑换与被邀请人禁止；总开关。
 * 运行：tsx --conditions=react-server ops/verify-partner-db.ts
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray, or } from 'drizzle-orm'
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

  // ── 价格公式 ──
  assert.equal(T.tierRate('0.2011', '0.03', 'agent'), '0.160880'); assert.equal(T.tierRate('0.2011', '0.03', 'channel'), '0.140770')
  assert.equal(T.tierRate('0.1207', '0.09', 'agent'), '0.108000'); assert.equal(T.tierRate('0.1207', '0.09', 'channel'), '0.099000') // 进货价保底
  assert.equal(T.tierRate('1', '0.95', 'agent'), '1.000000'); assert.equal(T.tierRate('1', '0.95', 'channel'), '1.000000') // 毛利太薄时不高于标准价
  assert.equal(T.tierRate('1', null, 'channel'), '1.000000'); assert.equal(T.tierRate('0', '0', 'agent'), '0.000000')
  assert.equal(T.tierRate('0.000001', '0', 'agent'), '0.000001')
  for (let i = 0; i < 3000; i++) {
    const s = Math.ceil(Math.random() * 3e7), c = Math.floor(s * Math.random()), f = (n: number) => (n / 1e6).toFixed(6)
    const a = Number(T.tierRate(f(s), f(c), 'agent')), ch = Number(T.tierRate(f(s), f(c), 'channel'))
    assert.ok(c / 1e6 <= ch && ch <= a && a <= s / 1e6)
  }

  const id = randomUUID(), group = 'fixture-' + id, unitId = 'unit-' + id
  const uids: string[] = []
  const mk = async (name: string, more: Partial<typeof S.users.$inferInsert> = {}) => { const [u] = await db.insert(S.users).values({ email: name + '-' + id + '@test.local', ...more }).returning(); uids.push(u.id); return u }
  const add = (userId: string, yuan: number, type: string) => db.insert(S.creditLedger).values({ userId, deltaMicroCny: yuan * 1_000_000, type })
  const old = new Date(Date.now() - 8 * 86400_000)
  const age = (inviterId: string) => db.update(S.commissions).set({ createdAt: old }).where(eq(S.commissions.inviterId, inviterId))
  const coms = (inviteeId: string) => db.select().from(S.commissions).where(eq(S.commissions.inviteeId, inviteeId))
  const [model] = await db.insert(S.models).values({ modelId: id, upstreamId: id, displayName: id, productGroup: 'unassigned', contextWindow: 1_000_000, listInput: 0, listOutput: 0, listCacheRead: 0, listCacheWrite: 0, upstreamCny: {} }).returning()
  await db.insert(S.productGroupSettings).values({ groupId: group, ratio: 1, status: 'pending' })
  try {
    const admin = await mk('admin', { role: 'admin' }), a = await mk('a'), b = await mk('b', { invitedBy: a.id }), c = await mk('c', { invitedBy: b.id })
    const agent = await mk('agent', { priceTier: 'agent' }), channel = await mk('channel', { priceTier: 'channel' })
    // 标准价 10/50，进货价 5/45：输出的代理价被进货价保底（54 > 50）压到标准价，没有差价
    const prices = { input: '10', output: '50', cacheRead: null, cacheWrite: null }, cost = { input: '5', output: '45', cacheRead: null, cacheWrite: null }
    await saveCnyDraft({ modelRowId: model.id, expectedVersion: 0, prices, maxPromptTokens: 1_000_000, changedBy: 'fixture' })
    const [check] = await db.insert(S.modelPublishChecks).values({ modelRowId: model.id, priceVersion: 1, productGroup: group, upstreamModel: id, upstreamGroup: 'mock', channelId: 1, costs: cost, prices, maxPromptTokens: 1_000_000, contextWindow: 1_000_000, evidence: 'mock fixture', actorId: admin.id, status: 'mock_approved', expiresAt: new Date(Date.now() + 600_000), approvedAt: new Date() }).returning()
    const keys = new Map<string, string>()
    const spend = async (userId: string, input: number, output = 1) => {
      if (!keys.has(userId)) keys.set(userId, (await db.insert(S.apiKeys).values({ userId, name: 'f', keyHash: randomUUID(), productGroup: group }).returning())[0].id)
      const requestId = randomUUID(), keyId = keys.get(userId)!
      const { budget } = await reserveMockBudget({ requestId, userId, keyId, checkId: check.id, maxInput: input, maxOutput: output })
      const run = () => recordCnyUsage({ requestId, userId, keyId, requestedModel: id, snapshot: budget.snapshot, requireBudget: true }, { input, output: 0, cacheRead: 0, cacheWrite: 0 })
      const r = await run(); assert.equal((await run()).applied, false) // 重复结算不重复返佣
      return { ...r, budget }
    }

    // ── 按档位扣费（Token）──
    for (const u of [a, b, c, agent, channel]) await add(u.id, 100, 'topup')
    assert.equal((await spend(a.id, 100_000)).revenueMicroCny, 1_000_000)
    const ag = await spend(agent.id, 100_000)
    assert.equal(ag.revenueMicroCny, 800_000); assert.equal(ag.budget.snapshot.tier, 'agent'); assert.equal(Number(ag.budget.snapshot.standard?.input), 10); assert.equal(ag.budget.snapshot.prices.output, '50.000000')
    assert.equal((await spend(channel.id, 100_000)).revenueMicroCny, 700_000)

    // ── A→B→C：B、C 都付标准价；A 只赚 B，B 只赚 C ──
    assert.equal((await spend(b.id, 100_000)).revenueMicroCny, 1_000_000); assert.equal((await spend(c.id, 200_000)).revenueMicroCny, 2_000_000)
    let [x] = await coms(b.id); assert.equal(x.inviterId, a.id); assert.equal(x.amountMicroCny, 200_000)
    ;[x] = await coms(c.id); assert.equal(x.inviterId, b.id); assert.equal(x.amountMicroCny, 400_000)
    assert.equal((await db.select().from(S.commissions).where(eq(S.commissions.inviterId, a.id))).length, 1)

    // ── 只算自己充值的钱：充 1 元、送 9 元，消费 2 元，只有 1 元算 ──
    const gift = await mk('gift', { invitedBy: a.id }); await add(gift.id, 1, 'topup'); await add(gift.id, 9, 'adjustment')
    await spend(gift.id, 200_000); [x] = await coms(gift.id); assert.equal(x.amountMicroCny, 200_000)
    await spend(gift.id, 200_000); assert.equal((await coms(gift.id)).length, 1)

    // ── 渠道邀请的、已判作弊的不返 ──
    const byChannel = await mk('bych', { invitedBy: channel.id }), bad = await mk('bad', { invitedBy: a.id, referralStatus: 'blocked' })
    for (const u of [byChannel, bad]) { await add(u.id, 10, 'topup'); await spend(u.id, 100_000); assert.equal((await coms(u.id)).length, 0) }

    // ── 按张：预扣锁定代理价；少出按比例；全额退款没有佣金 ──
    await db.insert(S.unitModels).values({ modelId: unitId, kind: 'image', unit: 'image', prices: { 标准: '0.2' }, costs: { 标准: '0.03' }, status: 'live', actorId: admin.id, upstream: { provider: 'x', origin: 'https://x.test', upstreamModel: 'x', credentialRef: 'YUNMENG_ROUTE_KEY_X', authStyle: 'bearer' } })
    const hold = async (userId: string, units: number) => { const requestId = randomUUID(); const h = await U.holdUnits({ requestId, userId, keyId: randomUUID(), modelId: unitId, version: 1, variant: '标准', units }); return { requestId, ...h } }
    assert.equal((await hold(agent.id, 1)).amount, 160_000); assert.equal((await hold(channel.id, 1)).amount, 140_000)
    const h1 = await hold(b.id, 4); assert.equal(h1.amount, 800_000)
    await U.settleUnits(h1.requestId, 3); await U.settleUnits(h1.requestId, 3)
    const unitCom = (await coms(b.id)).find(r => r.requestId === h1.requestId)!; assert.equal(unitCom.revenueMicroCny, 600_000); assert.equal(unitCom.amountMicroCny, 120_000)
    const h2 = await hold(b.id, 1); await U.refundUnits(h2.requestId, '上游拒绝'); assert.equal((await coms(b.id)).length, 2)
    assert.equal((await U.listUnitPrices('agent')).find(r => r.modelId === unitId)!.prices['标准'], '0.160000')
    assert.equal((await pricesForTier([], [{ modelId: unitId, displayName: '', kind: 'image', unit: 'image', prices: { 标准: '0.2' } }], 'channel'))[1][0].prices['标准'], '0.140000')
    assert.equal((await listTierRows()).find(r => r.modelId === unitId)!.agent, '0.160000')

    // ── 解锁与冻结：B 只有 C 一个好友，佣金锁着；满 3 个有效好友后一起入账 ──
    await age(b.id); assert.equal(await C.releaseCommissions(b.id), 0)
    const c2 = await mk('c2', { invitedBy: b.id }), c3 = await mk('c3', { invitedBy: b.id })
    await spend(c.id, 800_000); for (const u of [c2, c3]) await add(u.id, 100, 'topup')
    await spend(c2.id, 1_000_000); await spend(c3.id, 999_999)
    await age(b.id); assert.equal((await C.inviteesOf(b.id)).filter(i => i.valid).length, 2); assert.equal(await C.releaseCommissions(b.id), 0) // 差一点点不算
    await spend(c3.id, 100_000)
    const before = await getBalanceMicroCny(b.id), locked = (await C.commissionTotals(b.id)).pending
    const race = await Promise.all([C.releaseCommissions(b.id), C.releaseCommissions(b.id), C.releaseCommissions(b.id)])
    const paidOut = race.reduce((s, n) => s + n, 0)
    assert.equal(paidOut, locked - 200_000); assert.equal(race.filter(n => n > 0).length, 1) // 刚产生的那笔还没满 7 天
    assert.equal(await getBalanceMicroCny(b.id) - before, paidOut); assert.equal((await C.commissionTotals(b.id)).pending, 200_000)

    // ── 代理不用解锁 ──
    const d = await mk('d', { invitedBy: agent.id }); await add(d.id, 1000, 'topup'); for (let i = 0; i < 4; i++) await spend(d.id, 1_000_000)
    assert.equal(await C.releaseCommissions(agent.id), 0); await age(agent.id); assert.equal(await C.releaseCommissions(agent.id), 8_000_000)
    assert.equal(await C.releaseCommissions(agent.id), 0)

    // ── 同网络标记：冻结到人工确认；作弊则取消 ──
    const ip = I.ipDigest('203.0.113.9')!; assert.equal(I.ipDigest('unknown'), null); assert.ok(!ip.includes('203'))
    await db.update(S.users).set({ ipHash: ip }).where(eq(S.users.id, agent.id))
    assert.equal(await I.looksSelfInvited({ id: agent.id, ipHash: ip }, ip), true); assert.equal(await I.looksSelfInvited({ id: agent.id, ipHash: ip }, I.ipDigest('203.0.113.10')), false); assert.equal(await I.looksSelfInvited({ id: agent.id, ipHash: ip }, null), false)
    const f = await mk('f', { invitedBy: agent.id, referralStatus: 'flagged' }); await add(f.id, 100, 'topup'); await spend(f.id, 100_000); await age(agent.id)
    assert.equal(await C.releaseCommissions(agent.id), 0)
    await assert.rejects(() => I.reviewReferral(f.id, true, agent.id), /未授权/)
    await I.reviewReferral(f.id, true, admin.id); assert.equal(await C.releaseCommissions(agent.id), 200_000)
    await spend(f.id, 100_000); assert.equal(await I.reviewReferral(f.id, false, admin.id), 1); await age(agent.id); assert.equal(await C.releaseCommissions(agent.id), 0)

    // ── 提现 ──
    const form = { method: 'alipay', account: 'a@b.c', payee: '张三' }
    assert.equal(await W.withdrawable(agent.id), 8_200_000)
    await assert.rejects(() => W.requestWithdrawal(agent.id, { ...form, amountYuan: '8' }), /最少/)
    await assert.rejects(() => W.requestWithdrawal(agent.id, { ...form, amountYuan: '60' }), /超过可提现/) // 余额够 60，但佣金只有 8.2
    await add(agent.id, 100, 'commission'); assert.equal(await W.withdrawable(agent.id), 108_200_000)
    const bal = await getBalanceMicroCny(agent.id)
    const tries = await Promise.allSettled(Array.from({ length: 3 }, () => W.requestWithdrawal(agent.id, { ...form, amountYuan: '60' })))
    assert.equal(tries.filter(t => t.status === 'fulfilled').length, 1); assert.equal(await getBalanceMicroCny(agent.id), bal - 60_000_000); assert.equal(await W.withdrawable(agent.id), 48_200_000)
    let [w] = await W.listMyWithdrawals(agent.id)
    await assert.rejects(() => W.decideWithdrawal(w.id, true, '', agent.id), /未授权/); await assert.rejects(() => W.decideWithdrawal(w.id, false, ' ', admin.id), /原因/)
    await W.decideWithdrawal(w.id, false, '账号不对', admin.id); await assert.rejects(() => W.decideWithdrawal(w.id, true, '', admin.id), /已处理/)
    assert.equal(await getBalanceMicroCny(agent.id), bal); assert.equal(await W.withdrawable(agent.id), 108_200_000)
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
    await assert.rejects(() => A.submitApplication(s1.id, apply), /已经是代理/)
    // 过期的码不能用，可以重新申请
    const up = await A.decideApplication((await A.submitApplication(s1.id, { ...apply, tier: 'channel' })).id, true, '', admin.id)
    await db.update(S.tierApplications).set({ codeExpiresAt: old }).where(eq(S.tierApplications.id, up.id))
    await assert.rejects(() => A.redeemTierCode(s1.id, up.code!), /过期/); await A.submitApplication(s1.id, { ...apply, tier: 'channel' })
    await A.resetTier(s1.id, admin.id)

    // ── 邀请码 ──
    const [ic, ic2] = await Promise.all([I.ensureInviteCode(a), I.ensureInviteCode(a)]); assert.equal(ic, ic2)
    assert.equal((await I.findInviter(ic.toLowerCase()))!.id, a.id); assert.equal(await I.findInviter('zzzzzzzz'), null); assert.equal(await I.findInviter(await I.ensureInviteCode(channel)), null)

    // ── 总开关关闭：都按标准价，不返佣 ──
    process.env.YUNMENG_REFERRAL = 'off'
    const n = (await coms(b.id)).length
    assert.equal((await spend(agent.id, 100_000)).revenueMicroCny, 1_000_000); await spend(b.id, 100_000); assert.equal((await coms(b.id)).length, n); assert.equal(await I.findInviter(ic), null)
    console.log('三档价格、直接邀请人差价、充值口径、解锁冻结、并发入账、防自邀、提现、申请兑换与总开关通过')
  } finally {
    await db.delete(S.commissions).where(or(inArray(S.commissions.inviteeId, uids), inArray(S.commissions.inviterId, uids)))
    for (const t of [S.withdrawals, S.tierApplications, S.requestBudgets, S.usageCharges, S.unitCharges, S.usageDaily, S.creditLedger, S.apiKeys]) await db.delete(t).where(inArray(t.userId, uids))
    await db.delete(S.unitModels).where(eq(S.unitModels.modelId, unitId))
    await db.delete(S.modelPublishChecks).where(eq(S.modelPublishChecks.modelRowId, model.id)); await db.delete(S.modelPriceHistory).where(eq(S.modelPriceHistory.modelRowId, model.id)); await db.delete(S.models).where(eq(S.models.id, model.id))
    await db.delete(S.productGroupSettings).where(eq(S.productGroupSettings.groupId, group)); await db.delete(S.users).where(inArray(S.users.id, uids))
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
