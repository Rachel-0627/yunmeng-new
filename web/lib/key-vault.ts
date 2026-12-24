/**
 * 用户 API Key 的加密保存：让本人登录后能再次复制、再次导入。
 *
 * - 密文格式「钥匙指纹:密文」，用 SECRETS_KEK 加密（AES-256-GCM），钥匙不在库里；鉴权仍只用哈希。
 * - 没配 SECRETS_KEK 时返回 null：密钥照常能建，只是和以前一样之后不能再复制。
 * - 解开后必须与该行的哈希一致才返回，密文被换到别的行、或密钥已被重新生成时都当作不能复制。
 */
import { decrypt, encrypt } from './secrets/crypto'
import { currentKek, fingerprint, hasKek, kekByFingerprint } from './secrets/keys'
import { hashKey } from './keys'
import { logger } from './logger'

export function sealUserKey(plaintext: string): string | null {
  if (!hasKek()) return null
  try {
    const kek = currentKek()
    return fingerprint(kek) + ':' + encrypt(plaintext, kek)
  } catch (e) {
    logger.error('用户密钥加密保存失败', { detail: e instanceof Error ? e.message : 'unknown' })
    return null
  }
}

export function openUserKey(row: { keyCipher: string | null; keyHash: string }): string | null {
  if (!row.keyCipher) return null
  const at = row.keyCipher.indexOf(':'), kek = kekByFingerprint(row.keyCipher.slice(0, at))
  if (!kek) return null
  try {
    const plaintext = decrypt(row.keyCipher.slice(at + 1), kek)
    return hashKey(plaintext) === row.keyHash ? plaintext : null
  } catch { return null }
}
