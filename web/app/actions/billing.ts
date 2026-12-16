'use server'
export type CheckoutState = { error: string } | undefined
export async function startCheckout(_prev: CheckoutState, _formData: FormData): Promise<CheckoutState> {
  return { error: '充值暂未开放，后续接入卡密兑换。' }
}
