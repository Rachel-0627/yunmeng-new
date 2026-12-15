'use server'
export type Check = { name: string; ok: boolean; detail: string }
export type PayTestState = { ok: boolean; message: string; checks?: Check[] } | undefined
export async function testPaymentChannel(): Promise<PayTestState> {
  return { ok: false, message: '1A：海外支付通道已停用，不发起外部请求。' }
}
