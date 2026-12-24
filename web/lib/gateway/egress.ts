/**
 * 3A 真实上游安全出口。
 *
 * 规则（与 2F egress-policy 一致，并真正落到连接层）：
 *   1. 出口授权只来自服务端代码与环境变量，不来自数据库：数据库被改也不能把请求导向任意地址。
 *   2. 先解析 DNS，全部结果必须是公网 IPv4，再把连接固定到已校验的地址（防 DNS rebinding）。
 *   3. TLS 校验证书并保留原域名 SNI；不跟随重定向；有总超时与中止信号。
 *   4. 密钥只在这里组装进请求头，绝不记录日志或返回给调用方。
 */
import { lookup as dnsLookup } from 'node:dns/promises'
import { request as httpsRequest, Agent } from 'node:https'
import { Readable } from 'node:stream'
import type { LookupFunction } from 'node:net'
import { isPublicV4 } from './egress-policy'
import { validateRoute, type RouteConfig, type RouteProtocol, type RouteAuth } from './route-types'

export type EgressGrant = { provider: string; origin: string; protocol: RouteProtocol; authStyle: RouteAuth; label: string; builtin: boolean }

/** 官方直连地址内置在代码中；中转站等其它地址只能通过服务端环境变量授权。 */
export const BUILTIN_GRANTS: EgressGrant[] = [
  { provider: 'openai', origin: 'https://api.openai.com', protocol: 'openai', authStyle: 'bearer', label: 'OpenAI 官方（ChatGPT / GPT 系列）', builtin: true },
  { provider: 'anthropic', origin: 'https://api.anthropic.com', protocol: 'anthropic', authStyle: 'x-api-key', label: 'Anthropic 官方（Claude 系列）', builtin: true },
]

/**
 * YUNMENG_EGRESS_ALLOWLIST：JSON 数组，例如
 *   [{"provider":"zexi","origin":"https://relay.example.com","protocol":"openai","authStyle":"bearer","label":"中转站"}]
 * 格式错误时整体拒绝（失败关闭），不会静默放行。
 */
export function egressGrants(raw = process.env.YUNMENG_EGRESS_ALLOWLIST): EgressGrant[] {
  if (!raw || !raw.trim()) return BUILTIN_GRANTS
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { throw new Error('YUNMENG_EGRESS_ALLOWLIST 不是合法 JSON') }
  if (!Array.isArray(parsed) || parsed.length > 50) throw new Error('YUNMENG_EGRESS_ALLOWLIST 必须是最多 50 项的数组')
  const extra = parsed.map((item): EgressGrant => {
    if (!item || typeof item !== 'object') throw new Error('出口授权项无效')
    const g = item as Record<string, unknown>
    const protocol = g.protocol, authStyle = g.authStyle
    if (protocol !== 'openai' && protocol !== 'anthropic') throw new Error('出口授权协议无效')
    if (authStyle !== 'bearer' && authStyle !== 'x-api-key' && authStyle !== 'raw') throw new Error('出口授权鉴权方式无效')
    // 借用真实路由的地址规则：仅 HTTPS 域名根地址，不允许 IP、端口或本地域名。
    const checked = validateRoute({ mode: 'real', provider: String(g.provider ?? ''), origin: String(g.origin ?? ''), upstreamGroup: 'default', upstreamModel: 'probe', channelId: 1, protocol, authStyle, credentialRef: 'YUNMENG_ROUTE_KEY_PROBE', costs: { input: '0', output: '0', cacheRead: null, cacheWrite: null }, evidence: 'allowlist' })
    if (BUILTIN_GRANTS.some(b => b.provider === checked.provider)) throw new Error('不能覆盖内置供应商标识')
    return { provider: checked.provider, origin: checked.origin, protocol, authStyle, label: typeof g.label === 'string' && g.label.trim() ? g.label.trim().slice(0, 60) : checked.origin, builtin: false }
  })
  const all = [...BUILTIN_GRANTS, ...extra]
  if (new Set(all.map(g => g.provider + '|' + g.origin + '|' + g.protocol)).size !== all.length) throw new Error('出口授权存在重复项')
  return all
}

export function authorizeEgress(config: RouteConfig, grants = egressGrants()): EgressGrant {
  const c = validateRoute(config)
  if (c.mode !== 'real' || !c.credentialRef) throw new Error('仅真实路由可使用出口')
  const matches = grants.filter(g => g.provider === c.provider && g.origin === c.origin && g.protocol === c.protocol && g.authStyle === c.authStyle)
  if (matches.length !== 1) throw new Error('上游地址未获得服务端出口授权')
  return matches[0]
}

// ── 测试钩子：仅 CI 脚本可用，生产部署模式下一律拒绝 ──
type TestHooks = { resolve: (host: string) => Promise<string[]>; port: number; ca: string; allowLoopback: true }
let hooks: TestHooks | null = null
export function setEgressTestHooks(h: TestHooks | null) {
  if (process.env.NODE_ENV === 'production' || process.env.YUNMENG_DEPLOY_MODE === 'production') throw new Error('生产环境禁止替换出口')
  hooks = h
}

async function resolvePinned(hostname: string): Promise<string> {
  const addresses = hooks ? await hooks.resolve(hostname) : (await dnsLookup(hostname, { all: true, family: 4 })).map(a => a.address)
  if (!addresses.length || addresses.length > 32) throw new Error('DNS 解析结果无效')
  const ok = (ip: string) => isPublicV4(ip) || (hooks?.allowLoopback === true && ip === '127.0.0.1')
  // 任一地址落在内网/保留段即整体拒绝，防止混合解析把流量引到内网。
  if (addresses.some(ip => !ok(ip))) throw new Error('DNS 地址不在允许的公网 IPv4 范围')
  return addresses[0]
}

function pinnedLookup(address: string): LookupFunction {
  return ((_host: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    if (options && options.all) callback(null, [{ address, family: 4 }])
    else callback(null, address, 4)
  }) as unknown as LookupFunction
}

export function upstreamAuthHeaders(credential: string, style: RouteAuth): Record<string, string> {
  if (!credential || credential.length > 512 || /[\r\n\s]/.test(credential)) throw new Error('上游凭据格式无效')
  if (style === 'x-api-key') return { 'x-api-key': credential }
  if (style === 'raw') return { Authorization: credential }
  return { Authorization: 'Bearer ' + credential }
}

/** 请求内容确定没有发到上游（解析、连接或 TLS 握手阶段就失败），不可能产生费用。 */
export class NotSentError extends Error {}
export const notSent = (e: unknown) => e instanceof NotSentError ? e : new NotSentError(e instanceof Error ? e.message : '未发送')

const agent = new Agent({ keepAlive: true, maxSockets: 512, timeout: 15 * 60 * 1000 })
const DROP_RESPONSE_HEADERS = new Set(['set-cookie', 'connection', 'keep-alive', 'transfer-encoding', 'content-length', 'content-encoding'])

export type EgressInit = { method: 'GET' | 'POST'; path: string; headers?: Record<string, string>; body?: string; signal: AbortSignal; credential: string; download?: boolean }
/** 上游接口路径只允许 /v1/…；下载（如生图结果链接）放宽到同源任意路径 + 查询串，但只许 GET。 */
const API_PATH = /^\/v1\/[A-Za-z0-9/_.-]{1,160}(\?variant=(video|thumbnail|spritesheet))?$/
const DOWNLOAD_PATH = /^\/[A-Za-z0-9/_.-]{1,200}(\?[A-Za-z0-9_.~%=&+-]{0,2048})?$/

/** 发起一次真实上游请求；返回的 Response 状态码原样保留，由调用方判断。 */
export async function egressFetch(config: RouteConfig, init: EgressInit): Promise<Response> {
  const grant = authorizeEgress(config)
  const pathOk = init.download ? init.method === 'GET' && init.body === undefined && DOWNLOAD_PATH.test(init.path) : API_PATH.test(init.path)
  if (!pathOk || init.path.includes('..')) throw new Error('上游路径无效')
  const url = new URL(grant.origin)
  let address: string
  try { address = await resolvePinned(url.hostname); init.signal.throwIfAborted() } catch (e) { throw notSent(e) }
  const headers: Record<string, string> = {
    Accept: 'application/json, text/event-stream',
    'User-Agent': 'yunmeng-gateway/1.0',
    ...(init.headers ?? {}),
    ...upstreamAuthHeaders(init.credential, config.authStyle),
    Host: url.hostname,
  }
  if (config.protocol === 'anthropic') headers['anthropic-version'] ??= '2023-06-01'
  if (init.body !== undefined) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(init.body)) }
  return new Promise<Response>((resolve, reject) => {
    // TLS 握手完成前不会写出请求内容；复用的连接视为已发送（保守）。
    let sent = false
    const req = httpsRequest({
      host: url.hostname, servername: url.hostname, port: hooks?.port ?? 443, path: init.path, method: init.method, headers,
      lookup: pinnedLookup(address), agent: hooks ? false : agent, ...(hooks ? { ca: hooks.ca } : {}),
      rejectUnauthorized: true, signal: init.signal, timeout: 600_000,
    }, res => {
      const out = new Headers()
      for (const [k, v] of Object.entries(res.headers)) {
        if (v === undefined || DROP_RESPONSE_HEADERS.has(k.toLowerCase())) continue
        out.set(k, Array.isArray(v) ? v.join(', ') : v)
      }
      const status = res.statusCode ?? 502
      const body = status === 204 || status === 304 ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>)
      resolve(new Response(body, { status: status < 200 || status > 599 ? 502 : status, headers: out }))
    })
    // 套接字空闲超时（推理模型非流式可能数分钟无数据）；总时长由调用方信号控制。
    req.on('timeout', () => req.destroy(new Error('上游连接超时')))
    req.on('socket', socket => { if (req.reusedSocket || !socket.connecting) sent = true; else socket.once('secureConnect', () => { sent = true }) })
    req.on('error', e => reject(sent ? e : notSent(e)))
    if (init.body !== undefined) req.end(init.body); else req.end()
  })
}
