/** 生成结果本地存储：存取、去重、格式与大小校验、重试、总量上限、到期清理、分段请求。零外网、不用数据库。 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { audioKey, imageKey, videoKey, openMedia, saveMedia, pruneMedia, MEDIA_KEEP_MS } from '../lib/gateway/media-store'
import { parseRange, serveMedia } from '../lib/gateway/media-serve'

const dir = mkdtempSync(join(tmpdir(), 'yunmeng-media-'))
const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(100, 7)])
const ok = (b: Buffer) => async () => new Response(new Uint8Array(b))
async function main() {
  const k = imageKey('m', '/a.png')
  delete process.env.YUNMENG_MEDIA_DIR
  assert.equal(await saveMedia(k, 'image', ok(PNG)), false); assert.equal(await openMedia(k), null) // 没配置目录：整体关闭
  process.env.YUNMENG_MEDIA_DIR = dir; process.env.YUNMENG_MEDIA_MIN_FREE_MB = '1'

  let calls = 0
  const slow = async () => { calls++; await new Promise(r => setTimeout(r, 30)); return ok(PNG)() }
  assert.deepEqual(await Promise.all([1, 2, 3].map(() => saveMedia(k, 'image', slow))), [true, true, true]); assert.equal(calls, 1)
  const f = (await openMedia(k))!; assert.equal(f.type, 'image/png'); assert.equal(f.size, PNG.length)

  // 并发超过上限也都能存完
  assert.ok((await Promise.all(Array.from({ length: 12 }, (_, i) => saveMedia(imageKey('m', '/p' + i), 'image', slow)))).every(Boolean))

  // 第一次失败会重试；网页、SVG、类型不符都不保存，且短时间内不反复请求上游
  let n = 0
  assert.equal(await saveMedia(imageKey('m', '/retry'), 'image', async () => ++n === 1 ? new Response(null, { status: 404 }) : ok(PNG)()), true); assert.equal(n, 2)
  for (const bad of ['<html>', '<svg onload=alert(1)>', '']) assert.equal(await saveMedia(imageKey('m', bad), 'image', ok(Buffer.from(bad))), false)
  assert.equal(await saveMedia(videoKey('v'), 'video', ok(PNG)), false)
  let again = 0; assert.equal(await saveMedia(videoKey('v'), 'video', async () => { again++; return ok(PNG)() }), false); assert.equal(again, 0)
  assert.equal(await saveMedia(imageKey('m', '/cut'), 'image', async () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(PNG)); setTimeout(() => c.error(new Error('断线')), 5) } }))), false)
  const chunk = new Uint8Array(1024 * 1024); let sent = 0
  assert.equal(await saveMedia(imageKey('m', '/big'), 'image', async () => { sent = 0; return new Response(new ReadableStream({ pull(c) { if (sent++ === 0) c.enqueue(new Uint8Array(PNG)); else c.enqueue(chunk) } })) }), false)
  assert.ok(!readdirSync(dir).some(x => x.endsWith('.part')), '失败后不留临时文件')

  process.env.YUNMENG_MEDIA_MAX_MB = '10'; assert.equal(await saveMedia(imageKey('m', '/full'), 'image', ok(PNG)), false); delete process.env.YUNMENG_MEDIA_MAX_MB
  process.env.YUNMENG_MEDIA_MIN_FREE_MB = '999999999'; assert.equal(await saveMedia(imageKey('m', '/disk'), 'image', ok(PNG)), false); process.env.YUNMENG_MEDIA_MIN_FREE_MB = '1'
  assert.ok(await openMedia(k), '空间不足时不删没到期的文件')

  // 音频：mp3 / wav / ogg 认得出，图片不能当音频存
  for (const [name, head, type] of [['a', 'ID3', 'audio/mpeg'], ['b', '\xff\xfb\x90', 'audio/mpeg'], ['c', 'RIFF\0\0\0\0WAVE', 'audio/wav'], ['d', 'OggS', 'audio/ogg']]) {
    assert.equal(await saveMedia(audioKey(name), 'audio', ok(Buffer.concat([Buffer.from(head, 'latin1'), Buffer.alloc(50)]))), true)
    assert.equal((await openMedia(audioKey(name)))!.type, type)
  }
  assert.equal(await saveMedia(audioKey('png'), 'audio', ok(PNG)), false)

  const old = new Date(Date.now() - MEDIA_KEEP_MS - 1000), other = join(dir, 'other.txt')
  writeFileSync(other, 'x'); utimesSync(other, old, old); utimesSync(f.path, old, old)
  assert.equal(await openMedia(k), null); await pruneMedia(); assert.ok(!existsSync(f.path)); assert.ok(existsSync(other), '不删别的文件')

  assert.equal(parseRange(null, 10), null); assert.equal(parseRange('bytes=0-1,3-4', 10), null); assert.equal(parseRange('bytes=10-', 10), 'bad')
  assert.deepEqual(parseRange('bytes=0-', 10), { start: 0, end: 9 }); assert.deepEqual(parseRange('bytes=-3', 10), { start: 7, end: 9 }); assert.deepEqual(parseRange('bytes=2-99', 10), { start: 2, end: 9 })
  const g = (await openMedia(imageKey('m', '/p1')))!
  const res = serveMedia(new Request('http://x/', { headers: { Range: 'bytes=1-3' } }), g)
  assert.equal(res.status, 206); assert.equal(Buffer.from(await res.arrayBuffer()).toString(), 'PNG')
  assert.equal(serveMedia(new Request('http://x/', { headers: { Range: 'bytes=9999-' } }), g).status, 416)
  console.log('生成结果本地存储：存取、去重、校验、重试、上限、清理、分段请求 通过')
}
main().then(() => 0, e => { console.error(e); return 1 }).then(code => { rmSync(dir, { recursive: true, force: true }); process.exit(code) })
