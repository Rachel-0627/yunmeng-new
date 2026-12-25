/** 定时补查视频、音频任务（建议每分钟一次）：docker compose run --rm tools ops/poll-video-jobs.ts */
import { reconcileVideoJobs } from '../lib/gateway/videos'
import { reconcileAudioJobs } from '../lib/gateway/audio'
Promise.all([reconcileVideoJobs(200), reconcileAudioJobs(200)]).then(([video, audio]) => ({ video, audio })).then(r => { console.log(JSON.stringify(r)); process.exit(0) }).catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
