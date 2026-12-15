import { getCurrentUser } from '@/lib/auth'
import { createXlsx } from '@/lib/pricing/excel/xlsx'
import { HEADERS } from '@/lib/pricing/excel/validate'
export const dynamic='force-dynamic'
export async function GET(){
  const user=await getCurrentUser()
  if(user?.role!=='admin')return new Response('Unauthorized',{status:403})
  const bytes=createXlsx([HEADERS])
  return new Response(Buffer.from(bytes),{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="yunmeng-price-template.xlsx"','Cache-Control':'no-store'}})
}
