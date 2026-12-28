/** 很大的会话：先去掉较早的图片再解析。运行：npx tsx ops/verify-large-body.ts */
import assert from 'node:assert/strict'
import { BodyTooLarge, readLiveBody, textBytes } from '../lib/gateway/large-body'
import { parseLive } from '../lib/gateway/live-request'

const MB = 1024 * 1024
const img = (mb: number, c = 'A') => 'data:image/png;base64,' + c.repeat(Math.round(mb * MB))
const stream = (v: unknown) => new Blob([typeof v === 'string' ? v : JSON.stringify(v)]).stream() as ReadableStream<Uint8Array>
const read = async (v: unknown, t = 'input_text') => { const r = await readLiveBody(stream(v), t); r.release(); return r }
type Part = { type: string; text?: string; image_url?: unknown }
const turn = (i: number, mb: number) => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '第' + i + '句：引用 {"data":"x"} 和 data:image/png;base64,AAAA' }, { type: 'input_image', image_url: img(mb) }] })

async function main() {
  // 小请求原样不动
  const small = { model: 'm', input: [turn(0, 0.1)] }
  const s = await read(small)
  assert.equal(s.dropped, 0); assert.deepEqual(s.value, small)

  // 超过 16MB：去掉最早的，留最近的和全部文字
  const r = await read({ model: 'm', input: Array.from({ length: 20 }, (_, i) => turn(i, 1)) })
  const items = (r.value as { input: { content: Part[] }[] }).input
  assert.ok(r.dropped >= 10 && r.dropped < 20 && r.bytes <= 10 * MB + 5000, String(r.dropped))
  items.forEach((it, i) => {
    assert.equal(it.content[0].text, turn(i, 0).content[0].text)
    assert.equal(it.content[1].type, i < r.dropped ? 'input_text' : 'input_image')
  })
  assert.doesNotMatch(JSON.stringify(r.value).replace(/A{99,}/g, ''), /dropped-media/)
  parseLive(r.value, 'responses', r.bytes)
  // 多一轮时去掉的部分尽量不变，缓存才用得上
  const next = await read({ model: 'm', input: Array.from({ length: 21 }, (_, i) => turn(i, 1)) })
  assert.equal(next.dropped, r.dropped)

  // 工具输出里的图、生图结果、只有一张大图
  const mixed = await read({ model: 'm', input: [
    { type: 'image_generation_call', id: 'a', status: 'completed', result: 'A'.repeat(6 * MB) },
    { type: 'function_call_output', call_id: 'c', output: [{ type: 'input_image', image_url: img(6) }] },
    { type: 'function_call_output', call_id: 'd', output: JSON.stringify({ data: 'A'.repeat(2000), url: img(0.01) }) },
    turn(1, 8)] })
  const m = (mixed.value as { input: { type: string; output: unknown; content: Part[] }[] }).input
  assert.equal(m[0].type, 'message'); assert.equal((m[1].output as Part[])[0].type, 'input_text')
  assert.match(m[2].output as string, /data:image/); assert.equal(m[3].content[1].type, 'input_image')

  // Chat 和 Claude 的写法
  const chat = await read({ messages: Array.from({ length: 6 }, () => ({ role: 'user', content: [{ type: 'image_url', image_url: { url: img(4) } }] })) }, 'text')
  assert.equal((chat.value as { messages: { content: Part[] }[] }).messages[0].content[0].type, 'text')
  const claude = await read({ messages: Array.from({ length: 6 }, () => ({ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(4 * MB) } }] })) }, 'text')
  assert.equal((claude.value as { messages: { content: Part[] }[] }).messages[0].content[0].type, 'text')

  // 超过 100 张
  const many = await read({ model: 'm', input: Array.from({ length: 130 }, (_, i) => turn(i, 0.01)) })
  assert.equal(many.dropped, 60); parseLive(many.value, 'responses', many.bytes)

  // 任意位置切块，结果都一样
  const src = JSON.stringify({ model: 'm', input: Array.from({ length: 20 }, (_, i) => turn(i, 1)) }), bytes = new TextEncoder().encode(src)
  for (const size of [65_536, 1_000_003, 2 * MB - 7]) {
    let at = 0
    const cut = await readLiveBody(new ReadableStream<Uint8Array>({ pull(c) { if (at >= bytes.length) return c.close(); c.enqueue(bytes.slice(at, at + size)); at += size } }), 'input_text')
    cut.release(); assert.deepEqual(cut.value, r.value)
  }
  // 100MB 的会话也只留最近的图片；一张 13MB 的图照常保留
  const huge = await read({ model: 'm', input: Array.from({ length: 100 }, (_, i) => turn(i, 1)) })
  assert.ok(huge.received > 100 * MB && huge.bytes <= 10 * MB + 20_000 && huge.dropped < 100)
  assert.equal((await read({ model: 'm', input: [turn(0, 13)] })).dropped, 0)

  // 文字本身太大、超过 128MB
  await assert.rejects(read({ input: '字'.repeat(6 * MB) }), BodyTooLarge)
  await assert.rejects(read({ input: Array.from({ length: 33 }, (_, i) => turn(i, 4)) }), BodyTooLarge)
  await assert.rejects(read('{"a":'), /有效 JSON/)
  // 出错后不占着队列
  const both = await Promise.all([1, 2, 3].map(() => read({ input: Array.from({ length: 20 }, (_, i) => turn(i, 1)) })))
  assert.equal(both.length, 3)

  assert.ok(textBytes({ input: [turn(0, 5)] }) < 1000)
  console.log('verify-large-body 通过')
}
main().catch(e => { console.error(e); process.exit(1) })
