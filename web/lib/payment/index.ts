/** 旧美元支付适配器保留作参考，禁止国内站调用。 */
import type { PaymentProvider } from './provider'
export function getProvider(_name?: string): PaymentProvider {
  throw new Error('国内站旧支付通道已禁用')
}
export * from './provider'
