export const dynamic = 'force-dynamic'
export async function POST(): Promise<Response> {
  return Response.json({ error: '旧支付回调已禁用' }, { status: 503 })
}
