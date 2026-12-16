/** 容器健康检查：数据库可连接即健康，不暴露任何内部信息。 */
import { pingDb } from '@/lib/db'
export const dynamic = 'force-dynamic'
export async function GET() {
  try { await pingDb(); return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } }) }
  catch { return Response.json({ ok: false }, { status: 503 }) }
}
