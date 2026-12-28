/**
 * 官方价，只用来在价格页标「省多少」和「接近官方价」，不参与计费。单位和 variant 同 member_prices：Token 模型是元/百万 token。
 * 核对日期 2026-12-27。来源：apimart.ai 标的原价，加各厂商官网；两边不同时取低的，免得把便宜说大了。
 * 官方改价或新上架模型后要更新这里；没写的模型不标。
 *
 * 不标的：
 *   - 图像：官方按画质收费，差几十倍，云梦按张收且没有核实出图画质，没法直接比。
 *   - DeepSeek：官方空闲时段半价，按空闲价比云梦并不便宜，所以这里填空闲价。
 */
export const OFFICIAL_CHECKED = '2026 年 12 月 27 日', USD_CNY = 6.7004
type Official = Record<string, number>
const text = (rate: number, input: number, output: number, cacheRead?: number, cacheWrite?: number): Official => Object.fromEntries(Object.entries({ input, output, cacheRead, cacheWrite }).filter((e): e is [string, number] => e[1] !== undefined).map(([k, v]) => [k, v * rate]))
const usd = (...p: [number, number, number?, number?]) => text(USD_CNY, ...p), cny = (...p: [number, number, number?, number?]) => text(1, ...p)
/**
 * Seedance 每秒价：[不带参考视频, 带参考视频]。官方把参考视频的秒数也算钱，云梦只算成片，
 * 所以带参考的按「参考视频是成片一半长」乘 1.5。火山还有最低用量（5 秒成片至少按 9 秒算），实际只会更贵。
 */
const video = (specs: Record<string, [number, number]>, rate = 1): Official => Object.fromEntries(Object.entries(specs).flatMap(([k, [plain, ref]]) => [[k, plain * rate], [k + ' 有参考', ref * rate * 1.5]]))

export const OFFICIAL: Record<string, Official> = {
  'claude-fable-5-2': usd(8, 40, 0.2, 10), 'claude-fable-5-1': usd(10, 50, 0.25, 12.5), 'claude-fable-5': usd(10, 50, 1, 12.5),
  'claude-opus-5-5': usd(4, 20, 0.2, 5), 'claude-opus-5': usd(5, 25, 0.5, 6.25), 'claude-opus-4-8': usd(5, 25, 0.5, 6.25), 'claude-opus-4-6': usd(5, 25, 0.5, 6.25),
  'claude-sonnet-5-5': usd(2, 10, 0.1, 2.5), 'claude-haiku-5-5': usd(0.1, 0.5, 0.01, 0.125),
  'gpt-6.3-astra': usd(8, 40, 0.4, 10), 'gpt-6.2-astra': usd(8, 40, 0.4, 10), 'gpt-6-astra': usd(10, 50, 1, 12.5),
  'gpt-6.2-sol': usd(2, 10, 0.1, 2.5), 'gpt-6.1-sol': usd(2, 10, 0.1, 2.5), 'gpt-6-sol': usd(2, 10, 0.2, 2.5), 'gpt-6.1-terra': usd(1, 5, 0.05, 1.25),
  'gpt-5.6-sol': usd(5, 30, 0.5, 6.25), 'gpt-5.6-terra': usd(2, 12, 0.2, 2.5),
  'gemini-4-carbon': usd(4, 20, 0.2), 'gemini-4-neon': usd(3, 15, 0.15), 'gemini-4-hydrogen': usd(1.5, 7.5, 0.075),
  'gemini-helium': usd(1.5, 7.5, 0.075), 'gemini-3.5-flash-lite': usd(0.3, 2.5, 0.03), 'gemini-3.1-flash-lite': usd(0.25, 1.5, 0.025),
  'deepseek-v4-pro': cny(4.5, 13.5, 0.15), 'deepseek-v4.1-flash-1017-cheap': cny(1, 4, 0.02),
  'glm-5.4': cny(8, 28, 2), 'glm-5.3': cny(8, 28, 2), 'glm-5.3-flash': cny(0.8, 2.8, 0.23),
  'kimi-k3.1-pro': cny(13, 68, 1.3, 13), 'kimi-k3': cny(20, 100, 2), 'kimi-k2.7-code': usd(0.95, 4, 0.19),
  'qwen4-max': cny(10, 30), 'qwen3.8-flash': usd(0.1143, 0.3857, 0.0143),
  'minimax-m4': usd(0.8, 3.1, 0.05), 'minimax-m3.1-flash': cny(1, 4, 0.1), 'minimax-m3': usd(0.3, 1.2, 0.06),
  'mimo-v2.6-pro': cny(3, 6, 0.025), 'mimo-v2.6-flash': cny(1, 2, 0.02), hy3: cny(1, 4, 0.25),
  'seedance-select-2.6': video({ '720p': [1.512, 0.9072], '1080p': [3.742, 2.2355], '2160p': [6.026, 3.6934] }),
  // 火山限时 8 折（企业用户到 2027-01-31），结束后去掉第二个参数
  'seedance-select-2.6-flash': video({ '720p': [0.604, 0.3667], '1080p': [1.216, 0.7296] }, 0.8),
  'seedance-select-2.5': video({ '480p': [0.672, 0.4032], '720p': [1.512, 0.9072], '1080p': [3.742, 2.2355], '2160p': [6.026, 3.6934] }),
  'seedance-select-flash': video({ '480p': [0.06312, 0.0384], '720p': [0.14192, 0.0864] }, USD_CNY),
  'seedance-select-2.0': video({ '480p': [0.066, 0.04], '720p': [0.142, 0.08584], '1080p': [0.3544, 0.21568], '2160p': [0.722, 0.44432] }, USD_CNY),
  'seedance-select-fast': video({ '480p': [0.372, 0.2212], '720p': [0.8, 0.4757] }),
  'seedance-select-mini': video({ '480p': [0.232, 0.1412], '720p': [0.496, 0.3019] }),
  'seed-audio-1.5': { 标准: 1 / 60, 有参考: 6 / 60 }, 'seed-tts-3.0': { 标准: 0.134 },
}
/** 和官方价比的结果：数字 = 便宜百分之几（向下取整）；near = 差不多；null = 更贵或没有官方价，不标。 */
export type OfficialTag = number | 'near' | null
/** 便宜不超过 10%、贵不超过 5% 都算差不多。 */
export function officialTag(modelId: string, variant: string, price: string | null): OfficialTag {
  const official = OFFICIAL[modelId]?.[variant], ratio = Number(price) / official
  if (!official || price === null || !(ratio > 0) || ratio > 1.05 + 1e-9) return null
  return ratio >= 0.9 ? 'near' : Math.floor((1 - ratio) * 100 + 1e-9)
}
