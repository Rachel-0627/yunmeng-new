/** 顶部菜单切换页面时重新取角标数字（布局在站内跳转时不会重新渲染）。 */
import { hasOpsAccess } from '@/lib/auth/ops'
import { navBadges, opsTodo } from '@/lib/db/queries/ops-todo'
export const dynamic = 'force-dynamic'
export async function GET() {
  if (!(await hasOpsAccess())) return new Response('Unauthorized', { status: 403 })
  return Response.json(navBadges(await opsTodo()), { headers: { 'Cache-Control': 'no-store' } })
}
