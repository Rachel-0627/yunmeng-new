/**
 * 定时任务入口（Vercel Cron 调用，配置见 vercel.json）：
 *   /api/cron/poll-videos  视频、音频任务补查（每分钟）
 *   /api/cron/release-commissions  到期佣金入账（每天；用户打开邀请页时也会入账，不跑也不影响）
 *   /api/cron/prune-rate   清理过期限流窗口（每天）
 * 只接受 Authorization: Bearer <CRON_SECRET>；未配置 CRON_SECRET 时一律拒绝。
 */
import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { reconcileVideoJobs } from '@/lib/gateway/videos'
import { reconcileAudioJobs } from '@/lib/gateway/audio'
import { releaseAllCommissions } from '@/lib/partner/commission'
import { pruneRateBuckets } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const jobs: Record<string, () => Promise<unknown>> = {
  'poll-videos': async () => ({ video: await reconcileVideoJobs(200), audio: await reconcileAudioJobs(200) }),
  'release-commissions': () => releaseAllCommissions(),
  'prune-rate': async () => ({ pruned: (await pruneRateBuckets()).length }),
}

function authorized(header: string | null): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 16 || !header) return false
  const a = Buffer.from(header), b = Buffer.from('Bearer ' + secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function GET(req: Request, ctx: { params: Promise<{ job: string }> }) {
  if (!authorized(req.headers.get('authorization'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { job } = await ctx.params
  const run = Object.hasOwn(jobs, job) ? jobs[job] : undefined
  if (!run) return NextResponse.json({ error: 'unknown job' }, { status: 404 })
  try {
    const result = await run()
    console.log('[cron] ' + job + ' ok', JSON.stringify(result))
    return NextResponse.json({ ok: true, result })
  } catch (e) {
    console.error('[cron] ' + job + ' failed', e instanceof Error ? e.message : 'unknown error')
    return NextResponse.json({ error: 'job failed' }, { status: 500 })
  }
}
