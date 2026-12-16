/**
 * 3C 网关压测（对已部署的站点运行）：
 *   npm run loadtest -- --url=https://api.example.com --key=sk-gr-… --model=gpt-4.1-mini --kind=chat --concurrency=20 --requests=200 [--stream] [--max-tokens=16]
 * 统计状态码分布、延迟分位数、首字节时间（流式）、吞吐。会产生真实费用：请用测试账号与小模型、小 max_tokens。
 * 注意每把密钥默认最多 8 个并发、每分钟 120 次（YUNMENG_KEY_RPM），压测高并发请用多把密钥（--key 可逗号分隔）。
 */
const arg = (name: string, fallback?: string) => process.argv.find(a => a.startsWith('--' + name + '='))?.split('=').slice(1).join('=') ?? fallback
const flag = (name: string) => process.argv.includes('--' + name)
const pct = (xs: number[], p: number) => xs.length ? xs[Math.min(xs.length - 1, Math.floor(xs.length * p))] : NaN

async function main() {
  const url = arg('url'), keys = (arg('key') ?? '').split(',').filter(Boolean), model = arg('model')
  const kind = arg('kind', 'chat') as 'chat' | 'messages' | 'responses'
  const concurrency = Number(arg('concurrency', '10')), total = Number(arg('requests', '100')), stream = flag('stream'), maxTokens = Number(arg('max-tokens', '16'))
  if (!url || !keys.length || !model || !['chat', 'messages', 'responses'].includes(kind)) { console.error('用法见文件头注释'); process.exit(2) }
  const path = kind === 'chat' ? '/v1/chat/completions' : kind === 'messages' ? '/v1/messages' : '/v1/responses'
  const body = (i: number) => kind === 'responses' ? { model, input: 'Reply with the number ' + i, max_output_tokens: maxTokens, stream } : { model, messages: [{ role: 'user', content: 'Reply with the number ' + i }], max_tokens: maxTokens, stream }
  const statuses = new Map<number | string, number>(), latency: number[] = [], ttfb: number[] = []
  let next = 0
  const started = Date.now()
  const worker = async (w: number) => {
    while (true) {
      const i = next++; if (i >= total) return
      const key = keys[(w + i) % keys.length]
      const t0 = performance.now()
      try {
        const res = await fetch(url.replace(/\/+$/, '') + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(kind === 'messages' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { Authorization: 'Bearer ' + key }) }, body: JSON.stringify(body(i)) })
        if (res.body) { const reader = res.body.getReader(); let first = true; while (true) { const { done } = await reader.read(); if (first) { ttfb.push(performance.now() - t0); first = false } if (done) break } }
        statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1)
      } catch (e) { const k = e instanceof Error ? e.name : 'error'; statuses.set(k, (statuses.get(k) ?? 0) + 1) }
      latency.push(performance.now() - t0)
    }
  }
  await Promise.all(Array.from({ length: concurrency }, (_, w) => worker(w)))
  const secs = (Date.now() - started) / 1000
  latency.sort((a, b) => a - b); ttfb.sort((a, b) => a - b)
  console.log(JSON.stringify({ requests: total, concurrency, seconds: +secs.toFixed(1), rps: +(total / secs).toFixed(1), status: Object.fromEntries(statuses), latencyMs: { p50: Math.round(pct(latency, 0.5)), p95: Math.round(pct(latency, 0.95)), p99: Math.round(pct(latency, 0.99)) }, ...(stream ? { ttfbMs: { p50: Math.round(pct(ttfb, 0.5)), p95: Math.round(pct(ttfb, 0.95)) } } : {}) }, null, 2))
}
main().catch(e => { console.error(e); process.exit(1) })
