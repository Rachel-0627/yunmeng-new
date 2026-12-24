import { site } from '@/lib/site'
/** 客服邮箱链接，地址统一在 lib/site.ts。 */
export function SupportEmail() {
  return <a href={`mailto:${site.supportEmail}`} className="underline underline-offset-4 hover:text-[var(--fg)]">{site.supportEmail}</a>
}
