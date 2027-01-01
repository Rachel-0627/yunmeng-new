/** 独立国内费率。价格为十进制字符串，单位元/百万 token；金额为整数 micro CNY。 */
export type CnyPrices = { input: string; output: string; cacheRead: string | null; cacheWrite: string | null }
export type PriceSnapshot = {
  modelId: string; version: number; prices: CnyPrices;
  maxPromptTokens: number | null; costGroup: string; cost: CnyPrices;
  /** 只有取消会员等级以前的旧请求可能有：prices 是当时会员的价格，standard 是当时的标准售价（与价格历史核对用）。 */
  tier?: 'agent' | 'channel'; standard?: CnyPrices;
}
export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number }
const KEYS = ['input', 'output', 'cacheRead', 'cacheWrite'] as const
/** 6 位小数最多，禁止负值、科学计数法、空字符串与浮点计算。 */
export function normalizeRate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{1,12}(?:\.\d{1,6})?$/.test(value.trim())) throw new Error('价格须为非负十进制，最多六位小数')
  const [whole, fraction = ''] = value.trim().split('.')
  return String(BigInt(whole)) + '.' + fraction.padEnd(6, '0')
}
export function normalizePrices(prices: CnyPrices): CnyPrices {
  return { input: normalizeRate(prices.input), output: normalizeRate(prices.output),
    cacheRead: prices.cacheRead === null ? null : normalizeRate(prices.cacheRead),
    cacheWrite: prices.cacheWrite === null ? null : normalizeRate(prices.cacheWrite) }
}
function scaledRate(rate: string): bigint {
  return BigInt(normalizeRate(rate).replace('.', ''))
}
function checkedTokens(n: number): bigint {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Token 用量必须为非负安全整数')
  return BigInt(n)
}
function safeMicro(n: bigint): number {
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('计费金额超过安全范围')
  return Number(n)
}
/** 对四类 Token 累加后四舍五入到 micro CNY，不逐项舍入。 */
export function chargeMicroCny(prices: CnyPrices, usage: Usage): number {
  const p = normalizePrices(prices)
  let numerator = BigInt(0)
  for (const k of KEYS) {
    const n = checkedTokens(usage[k])
    if (n === BigInt(0)) continue
    const rate = p[k]
    if (rate === null) throw new Error('未配置的 Token 类型: ' + k)
    numerator += n * scaledRate(rate)
  }
  return safeMicro((numerator + BigInt(500000)) / BigInt(1000000))
}
/** 不使用历史官方美元价或倍率。成本与上游分组必须由明确的可信快照提供。 */
export function quoteCny(snapshot: PriceSnapshot, usage: Usage) {
  if (!snapshot.modelId || !Number.isSafeInteger(snapshot.version) || snapshot.version < 1 || !snapshot.costGroup.trim()) throw new Error('价格版本或成本分组未确认')
  const prompt = checkedTokens(usage.input) + checkedTokens(usage.cacheRead) + checkedTokens(usage.cacheWrite)
  checkedTokens(usage.output)
  if (!Number.isSafeInteger(snapshot.maxPromptTokens) || snapshot.maxPromptTokens === null || snapshot.maxPromptTokens <= 0 || prompt > BigInt(snapshot.maxPromptTokens)) throw new Error('上下文超出已验证价格范围或尚未配置')
  return { revenueMicroCny: chargeMicroCny(snapshot.prices, usage), costMicroCny: chargeMicroCny(snapshot.cost, usage) }
}
/** 按每类 Token、每条明确成本计算最差毛利。未知成本不允许发布。 */
export function checkCnyMargin(sell: CnyPrices, costs: CnyPrices[], minPct = 5): string | null {
  const p = normalizePrices(sell)
  if (!costs.length) return '缺少已确认成本'
  if (!Number.isInteger(minPct) || minPct < 0 || minPct > 100) throw new Error('毛利阈值无效')
  for (const cost of costs.map(normalizePrices)) {
    for (const k of KEYS) {
      const rate = p[k]
      if (rate === null) continue
      if (cost[k] === null) return '成本未知: ' + k
      const s = scaledRate(rate), c = scaledRate(cost[k]!)
      if ((s === BigInt(0) && c > BigInt(0)) || (s > BigInt(0) && (s - c) * BigInt(100) < s * BigInt(minPct))) return '毛利不足: ' + k
    }
  }
  return null
}
