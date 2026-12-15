'use server'
import type { Check } from './ops-payment-test'
export type WebhookTestState = { ok: boolean; message: string; checks?: Check[] } | undefined
export async function testWebhookDefenses(): Promise<WebhookTestState> {
  return { ok: false, message: '1A：旧支付回调已停用。' }
}
