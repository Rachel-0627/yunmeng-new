import { hasOpsAccess } from '@/lib/auth/ops'
import Link from 'next/link'
export default async function OpsPricing() {
  if (!(await hasOpsAccess())) return null
 return <main className="p-6"><h1>独立人民币定价</h1><p>旧美元倍率已停用。</p><Link href="/ops-2f8a/models">前往模型价格草稿</Link></main> }
