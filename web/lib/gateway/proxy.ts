/** 1A 仅建立人民币账本。1B 完成人民币费率和用量计费前，禁止请求上游。 */
export async function handleProxy(_req: Request, _upstreamPath: string): Promise<Response> {
  return Response.json({ type: 'error', error: { type: 'api_error', message: '人民币模型计费尚未启用' } }, { status: 503 })
}
