/**
 * 匿名限流用的客户端地址。只有明确声明部署在反向代理后（YUNMENG_TRUSTED_PROXIES=代理层数）时
 * 才读取 X-Forwarded-For，并取从右往左第 N 个地址；否则一律视为同一来源，避免伪造头绕过限流。
 */
import { isIP } from 'node:net'
export function clientIp(headers: Headers, hops = Number(process.env.YUNMENG_TRUSTED_PROXIES ?? '0')): string {
  if (!Number.isSafeInteger(hops) || hops < 1 || hops > 5) return 'direct'
  const real = headers.get('x-real-ip')?.trim()
  const chain = (headers.get('x-forwarded-for') ?? '').split(',').map(s => s.trim()).filter(Boolean)
  const candidate = chain.length >= hops ? chain[chain.length - hops] : real
  return candidate && isIP(candidate) ? candidate : 'unknown'
}
