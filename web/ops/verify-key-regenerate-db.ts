/** 重新生成 API Key：归属校验、旧密钥失效、设置不变、重复点击只生效一次、老密钥未选分组拒绝。运行：tsx ops/verify-key-regenerate-db.ts */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { db } from '../lib/db'
import { users, apiKeys } from '../lib/db/schema'
import { generateKey, hashKey } from '../lib/keys'
import { findActiveKeyByHash } from '../lib/db/queries/keys'
import { regenerateUserKey, revealUserKey } from '../lib/key-regenerate'
import { openUserKey, sealUserKey } from '../lib/key-vault'

async function main() {
  const s = randomUUID().slice(0, 8)
  const [u1] = await db.insert(users).values({ email: 'regen-u1-' + s + '@test.local' }).returning()
  const [u2] = await db.insert(users).values({ email: 'regen-u2-' + s + '@test.local' }).returning()
  try {
    const old = generateKey()
    const [k] = await db.insert(apiKeys).values({ userId: u1.id, name: '我的电脑', productGroup: 'claude', keyHash: old.hash, keyPrefix: old.display, dailyLimitMicroCny: 5_000_000, lastUsedAt: new Date() }).returning()
    const legacy = generateKey()
    const [lk] = await db.insert(apiKeys).values({ userId: u1.id, name: '老站', productGroup: 'Claude专属', keyHash: legacy.hash, status: 'disabled', newapiTokenId: 7 }).returning()

    // 别人的密钥：不存在
    assert.deepEqual(await regenerateUserKey(u2.id, k.id, ['claude'], old.display), { ok: false, error: '密钥不存在' })
    assert.ok(await findActiveKeyByHash(old.hash), '他人操作后旧密钥仍可用')
    // 老站未选分组：拒绝
    const lr = await regenerateUserKey(u1.id, lk.id, ['claude'], '')
    assert.equal(lr.ok, false)

    // 同一页面连点两次（并发或先后）：只有一次成功
    const [a, b] = await Promise.all([regenerateUserKey(u1.id, k.id, ['claude'], old.display), regenerateUserKey(u1.id, k.id, ['claude'], old.display)])
    assert.equal((await regenerateUserKey(u1.id, k.id, ['claude'], old.display)).ok, false, '页面上的旧前缀不能再换一次')
    const wins = [a, b].filter((r) => r.ok)
    assert.equal(wins.length, 1, '重复点击只生效一次')
    const win = wins[0] as Extract<typeof a, { ok: true }>
    assert.equal(await findActiveKeyByHash(old.hash), null, '旧密钥立即失效')
    const found = await findActiveKeyByHash(hashKey(win.plaintext))
    assert.ok(found && found.key.id === k.id, '新密钥可用且是同一行')
    assert.equal(found!.key.name, '我的电脑'); assert.equal(found!.key.productGroup, 'claude'); assert.equal(found!.key.dailyLimitMicroCny, 5_000_000)
    assert.equal(found!.key.lastUsedAt, null)
    assert.ok(found!.key.keyPrefix?.startsWith('sk-gr-') && win.plaintext.endsWith(found!.key.keyPrefix!.slice(-4)))
    // 再次复制：新密钥取得回来；别人的、旧的（没存密文）、禁用的、密文与哈希对不上的都取不到
    const got = await revealUserKey(u1.id, k.id, ['claude'])
    assert.ok(got.ok && got.plaintext === win.plaintext && win.saved)
    assert.equal((await revealUserKey(u2.id, k.id, ['claude'])).ok, false)
    const [row] = await db.select().from(apiKeys).where(eq(apiKeys.id, k.id))
    assert.ok(!row.keyCipher!.includes(win.plaintext)); assert.equal(openUserKey({ ...row, keyHash: old.hash }), null)
    assert.equal(openUserKey({ ...row, keyCipher: row.keyCipher!.slice(0, -6) + 'AAAAAA' }), null)
    await db.update(apiKeys).set({ status: 'disabled' }).where(eq(apiKeys.id, k.id)); assert.equal((await revealUserKey(u1.id, k.id, ['claude'])).ok, false)
    await db.update(apiKeys).set({ status: 'active', keyCipher: null }).where(eq(apiKeys.id, k.id)); assert.match(String((await revealUserKey(u1.id, k.id, ['claude']) as { error?: string }).error), /重新生成/)
    assert.notEqual(sealUserKey('a'), sealUserKey('a'))
    console.log('重新生成与取回密钥：归属校验、旧密钥失效、设置保留、并发只生效一次、老密钥未选分组拒绝 通过')
  } finally {
    await db.delete(apiKeys).where(inArray(apiKeys.userId, [u1.id, u2.id]))
    await db.delete(users).where(inArray(users.id, [u1.id, u2.id]))
    void eq
  }
  process.exit(0)
}
main().catch((e) => { console.error(e); process.exit(1) })
