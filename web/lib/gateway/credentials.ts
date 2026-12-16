/**
 * 3A 上游凭据读取。路由里只存引用，不存明文：
 *   YUNMENG_ROUTE_KEY_XXX     服务端环境变量
 *   secret:ROUTE_KEY_XXX      后台加密保存（app_secrets，需 SECRETS_KEK）
 */
export const ENV_REF = /^YUNMENG_ROUTE_KEY_[A-Z0-9_]{1,48}$/
export const SECRET_REF = /^secret:ROUTE_KEY_[A-Z0-9_]{1,48}$/
export function isCredentialRef(ref: unknown): ref is string {
  return typeof ref === 'string' && (ENV_REF.test(ref) || SECRET_REF.test(ref))
}
export function secretSlotOf(ref: string) {
  if (!SECRET_REF.test(ref)) throw new Error('不是加密凭据引用')
  return ref.slice('secret:'.length)
}
export async function readCredential(ref: string | null): Promise<string> {
  if (!ref || !isCredentialRef(ref)) throw new Error('凭据引用无效')
  let value: string | undefined
  if (ENV_REF.test(ref)) value = process.env[ref]
  else {
    // 动态导入：store.ts 标记 server-only，独立脚本只在真正需要时加载。
    const { getSecret } = await import('../secrets/store')
    value = await getSecret(secretSlotOf(ref))
  }
  if (!value) throw new Error('上游凭据未配置')
  return value
}
