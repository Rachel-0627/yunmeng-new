/**
 * 服务启动时开一个每小时一次的检查：到了每月 8 日就结算上个月的邀请佣金（lib/partner/settle.ts）。
 * 线上容器没有外部定时任务，所以由网站自己触发；重复触发不会重复发放。Vercel 走 /api/cron/settle-commissions。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.VERCEL || process.env.YUNMENG_REFERRAL !== 'on') return
  const { settleDue } = await import('./lib/partner/settle')
  const { logger } = await import('./lib/logger')
  const run = () => settleDue().catch(e => logger.error('佣金结算检查失败', { detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown' }))
  setTimeout(run, 60_000).unref()
  setInterval(run, 3600_000).unref()
}
