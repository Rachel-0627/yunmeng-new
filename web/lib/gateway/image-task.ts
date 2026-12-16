/**
 * 异步生图任务：部分中转站（如泽西）的 POST /v1/images/generations 先返回 202 + task_id、data 为空，
 * 需要轮询 GET /v1/images/tasks/{task_id} 直到出图。同步返回图片的上游不受影响。
 *
 * 结果约定（由 images.ts 结算）：
 *   - 出图：返回含 data 的响应体，按实际张数结算；
 *   - 上游明确失败：返回 data 为空，按 0 张全额退款；
 *   - 超时 / 一直查不到：抛错，扣款保留转人工核对（上游可能已经出图并扣费）。
 */
type Obj = Record<string, unknown>
const TASK_ID = /^[A-Za-z0-9_-]{1,128}$/
const FAILED = new Set(['failed', 'failure', 'error', 'cancelled', 'canceled', 'expired'])
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x)

/** 需要轮询时返回任务 ID：有合法 task_id、还没有图片、且不是明确失败。 */
export function pendingTaskId(body: unknown): string | null {
  if (!isObj(body)) return null
  const id = body.task_id ?? body.id
  if (typeof id !== 'string' || !TASK_ID.test(id)) return null
  if (Array.isArray(body.data) && body.data.length > 0) return null
  if (FAILED.has(String(body.status ?? '').toLowerCase())) return null
  return id
}

export type TaskFetcher = (path: string, timeoutMs: number) => Promise<Response>

/** 轮询直到出图、明确失败或到截止时间。连续查询出错超过上限也算超时（转人工）。 */
export async function pollImageTask(fetchTask: TaskFetcher, taskId: string, deadline: number, opts: { intervalMs?: number; maxErrors?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<Obj> {
  const interval = opts.intervalMs ?? 3000, maxErrors = opts.maxErrors ?? 5
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)))
  let errors = 0
  while (Date.now() + interval < deadline) {
    await sleep(interval)
    let body: unknown
    try {
      const res = await fetchTask('/v1/images/tasks/' + encodeURIComponent(taskId), Math.min(30000, Math.max(1000, deadline - Date.now())))
      if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) { await res.body?.cancel(); throw new Error('查询状态 ' + res.status) }
      body = await res.json()
    } catch (e) {
      if (++errors > maxErrors) throw new Error('生图任务查询连续失败：' + (e instanceof Error ? e.message.slice(0, 120) : 'unknown'))
      continue
    }
    if (!isObj(body)) continue
    const status = String(body.status ?? '').toLowerCase()
    if (FAILED.has(status)) return { data: [], usage: body.usage }
    if (Array.isArray(body.data) && body.data.length > 0) return { created: body.created, data: body.data, usage: body.usage }
  }
  throw new Error('生图任务超时')
}
