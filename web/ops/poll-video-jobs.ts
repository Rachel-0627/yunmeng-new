/** 定时补查视频任务（建议每分钟一次）：docker compose run --rm tools ops/poll-video-jobs.ts */
import { reconcileVideoJobs } from '../lib/gateway/videos'
reconcileVideoJobs(200).then(r => { console.log(JSON.stringify(r)); process.exit(0) }).catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
