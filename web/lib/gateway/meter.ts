/** 旧 USD 费率不得写入 CNY 账本。1B 重新接入计费。 */
import type { TokenUsage } from './usage'
export type MeterContext = { userId: string; keyId: string; requestedModel: string }
export async function recordUsage(_ctx: MeterContext, _usage: TokenUsage, _actualModel?: string): Promise<void> {
  throw new Error('1A: 人民币模型计费未启用')
}
