/** 异步生图任务轮询：出图、明确失败、超时、连续查询出错。 */
import assert from 'node:assert/strict'
import { pendingTaskId, pollImageTask, type TaskFetcher } from '../lib/gateway/image-task'
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })
const noSleep = async () => {}
const seq = (rs: (() => Response)[]): TaskFetcher & { paths: string[] } => { const paths: string[] = []; let i = 0; const f = (async (p: string) => { paths.push(p); return rs[Math.min(i++, rs.length - 1)]() }) as TaskFetcher & { paths: string[] }; f.paths = paths; return f }
async function main() {
  assert.equal(pendingTaskId({ id: 'aiimg_1_a', task_id: 'aiimg_1_a', status: 'queued', data: [] }), 'aiimg_1_a')
  assert.equal(pendingTaskId({ task_id: 'x1', status: 'success', deduplicated: true, data: [] }), 'x1')
  assert.equal(pendingTaskId({ task_id: 'x1', data: [{ url: 'u' }] }), null)
  assert.equal(pendingTaskId({ task_id: 'x1', status: 'failed', data: [] }), null)
  assert.equal(pendingTaskId({ task_id: '../evil', data: [] }), null)
  assert.equal(pendingTaskId({ created: 1, data: [{ b64_json: 'x' }] }), null)
  const far = Date.now() + 60000
  const ok = seq([() => json({ status: 'queued', data: [] }), () => json({ status: 'completed', data: [{ url: 'u' }], usage: { generated_images: 1 } })])
  const r = await pollImageTask(ok, 'aiimg_1_a', far, { sleep: noSleep, intervalMs: 1 })
  assert.equal((r.data as unknown[]).length, 1); assert.equal(ok.paths[0], '/v1/images/tasks/aiimg_1_a')
  const failed = await pollImageTask(seq([() => json({ status: 'failed', data: [] })]), 't', far, { sleep: noSleep, intervalMs: 1 })
  assert.deepEqual(failed.data, [])
  await assert.rejects(pollImageTask(seq([() => json({ error: 'x' }, 500)]), 't', far, { sleep: noSleep, intervalMs: 1, maxErrors: 2 }), /连续失败/)
  await assert.rejects(pollImageTask(seq([() => json({ status: 'queued', data: [] })]), 't', Date.now() + 30, { sleep: async () => { await new Promise(r => setTimeout(r, 10)) }, intervalMs: 5 }), /超时/)
  console.log('异步生图任务轮询通过')
}
main().catch(e => { console.error(e); process.exit(1) })
