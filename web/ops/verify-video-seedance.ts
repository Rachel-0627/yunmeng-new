/** 生视频计费规则与泽西 Seedance 格式转换（纯函数，不连库不联网）。 */
import assert from 'node:assert/strict'
import { parseVideoRequest, pickVideoVariant, heldSeconds, settledSeconds, secondsRangeError } from '../lib/gateway/video-request'
import { parseSeedanceRequest, normalizeSeedance, seedanceMediaPath, refLimitError, validRefLimits } from '../lib/gateway/video-seedance'

const vp = { '480p': '0.1624', '720p': '0.3472', '480p 有参考': '0.1778', '720p 有参考': '0.3808' }
// OpenAI 格式：图片参考按无视频价，视频参考按「有参考」价
assert.equal(pickVideoVariant(vp, parseVideoRequest({ model: 'm', prompt: 'x', size: '854x480', input_reference: { image_url: 'https://a/b.png' } })), '480p')
assert.equal(pickVideoVariant(vp, parseVideoRequest({ model: 'm', prompt: 'x', size: '854x480', input_reference: { video_url: 'https://a/b.mp4' } })), '480p 有参考')
assert.throws(() => parseVideoRequest({ model: 'm', prompt: 'x', input_reference: { video_url: 'http://a/b.mp4' } }), /input_reference/)

// 计费秒数：有视频参考最少 5 秒（预扣与结算），否则按实际、不超过预扣
assert.equal(heldSeconds(4, '480p 有参考'), 5); assert.equal(heldSeconds(4, '480p'), 4); assert.equal(heldSeconds(8, '720p 有参考'), 8)
assert.equal(settledSeconds(5, 4, '480p 有参考'), 5); assert.equal(settledSeconds(4, 3, '480p'), 3); assert.equal(settledSeconds(4, 9, '480p'), 4)
assert.equal(settledSeconds(4, null, '480p'), 4); assert.equal(settledSeconds(4, '4', '480p'), 4)

// 时长范围
assert.equal(secondsRangeError(4, 4, 15), null); assert.match(secondsRangeError(3, 4, 15)!, /4–15/); assert.match(secondsRangeError(16, 4, 15)!, /4–15/)
assert.equal(secondsRangeError(3, undefined, undefined), null)

// Seedance 请求：duration/resolution、content 多模态、视频参考判定、拒绝未开放参数
const p1 = parseSeedanceRequest({ model: 'seedance-select-mini', prompt: '湖面', duration: 4, resolution: '480p', ratio: '16:9' })
assert.deepEqual([p1.seconds, p1.resolution, p1.hasVideoReference], [4, '480p', false]); assert.equal(pickVideoVariant(vp, p1), '480p')
const p2 = parseSeedanceRequest({ model: 'seedance-select-mini', duration: 4, resolution: '720p', content: [{ type: 'text', text: '跟随' }, { type: 'image_url', role: 'reference_image', image_url: { url: 'https://a/c.png' } }, { type: 'video_url', role: 'reference_video', video_url: { url: 'https://a/m.mp4' } }] })
assert.equal(p2.payload.duration, 5); assert.equal(p2.seconds, 5) // 有视频参考不足 5 秒按 5 秒生成
assert.equal(p2.hasVideoReference, true); assert.equal(pickVideoVariant(vp, p2), '720p 有参考'); assert.equal(heldSeconds(p2.seconds, '720p 有参考'), 5)
const p3 = parseSeedanceRequest({ model: 'm', prompt: 'x', resolution: '720p', content: [{ type: 'text', text: 'y' }, { type: 'image_url', role: 'first_frame', image_url: { url: 'https://a/f.png' } }, { type: 'audio_url', role: 'reference_audio', audio_url: { url: 'https://a/v.mp3' } }] })
assert.equal(p3.hasVideoReference, false); assert.equal(p3.seconds, 5)
assert.equal(parseSeedanceRequest({ model: 'm', prompt: 'x', resolution: '4K' }).resolution, '2160p')
assert.equal(parseSeedanceRequest({ model: 'm', prompt: 'x', resolution: '4k' }).payload.resolution, '4k')
for (const bad of [{ model: 'm', prompt: 'x' }, { model: 'm', prompt: 'x', resolution: '720p', frames: 121 }, { model: 'm', prompt: 'x', resolution: '720p', callback_url: 'https://x' }, { model: 'm', prompt: 'x', resolution: '720p', draft: true }, { model: 'm', prompt: 'x', resolution: '720p', duration: 4.5 }, { model: 'm', resolution: '720p', content: [{ type: 'image_url', image_url: { url: 'https://a' } }] }, { model: 'm', prompt: 'x', resolution: '720p', content: [{ type: 'video_url', role: 'reference_image', video_url: { url: 'https://a' } }] }, { model: 'm', prompt: 'x', resolution: '720p', ratio: '2:1' }])
  assert.throws(() => parseSeedanceRequest(bad), JSON.stringify(bad))
assert.throws(() => pickVideoVariant(vp, parseSeedanceRequest({ model: 'm', prompt: 'x', resolution: '1080p' })), /1080p/)

// Seedance 结果：succeeded→completed，秒数取计费秒，成片地址只接受上游同源
const done = normalizeSeedance({ id: 'task_1', status: 'succeeded', content: { video_url: 'https://zexitongxue.com/seedance-media/a.mp4' }, usage: { billing_seconds: 4, output_video_duration: 4 } })
assert.deepEqual([done.video.status, done.video.seconds, done.video.id], ['completed', 4, 'task_1'])
// 查询接口的真实形状：status=completed、成片在顶层 video_url（带查询参数）
const q = normalizeSeedance({ success: true, id: 'task_2', status: 'completed', progress: 100, video_url: 'https://zexitongxue.com/ai-api/local-media?f=movie_d3d2.mp4&lm=1766038011&sig=Ab_c-9%2B', usage: { billing_seconds: 4, output_video_duration: 4 } })
assert.deepEqual([q.video.status, q.video.seconds], ['completed', 4])
assert.equal(seedanceMediaPath('https://zexitongxue.com', q.videoUrl), '/ai-api/local-media?f=movie_d3d2.mp4&lm=1766038011&sig=Ab_c-9%2B')
assert.equal(normalizeSeedance({ id: 't', status: 'running' }).video.status, 'in_progress')
assert.equal(normalizeSeedance({ id: 't', status: 'failed', error: { message: 'x' } }).video.status, 'failed')
assert.equal(normalizeSeedance({ id: 't', status: 'queued' }).video.status, 'queued')
assert.equal(seedanceMediaPath('https://zexitongxue.com', done.videoUrl), '/seedance-media/a.mp4')
assert.equal(seedanceMediaPath('https://zexitongxue.com', 'https://evil.example/a.mp4'), null)
assert.equal(seedanceMediaPath('https://zexitongxue.com', null), null)

// 参考素材按模型限额（2.6：图 30 / 视频 10 / 音频 10 / 总 50；2.6 Flash：10 / 5 / 5 / 20）
const img = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'image_url', role: 'reference_image', image_url: { url: 'https://a/' + i + '.png' } }))
const vid = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'video_url', role: 'reference_video', video_url: { url: 'https://a/' + i + '.mp4' } }))
const r26 = { image: 30, video: 10, audio: 10, total: 50 }, rFlash = { image: 10, video: 5, audio: 5, total: 20 }
const counted = parseSeedanceRequest({ model: 'm', prompt: 'x', resolution: '720p', content: [...img(11), ...vid(2)] })
assert.deepEqual(counted.refCounts, { image: 11, video: 2, audio: 0 })
assert.equal(refLimitError(counted.refCounts, r26), null)
assert.match(refLimitError(counted.refCounts, rFlash)!, /参考图片最多 10 个，本次 11 个/)
assert.match(refLimitError({ image: 10, video: 6, audio: 0 }, rFlash)!, /参考视频最多 5 个/)
assert.match(refLimitError({ image: 10, video: 5, audio: 6 }, rFlash)!, /参考音频最多 5 个/)
assert.match(refLimitError({ image: 30, video: 10, audio: 10 }, { ...r26, total: 49 })!, /参考素材总数最多 49 个，本次 50 个/)
assert.equal(refLimitError({ image: 30, video: 10, audio: 10 }, r26), null)
assert.equal(refLimitError({ image: 99, video: 0, audio: 0 }, undefined), null) // 旧模型未配置上限：不限（content 仍限 60 项）
// 无 480p 的模型：请求 480p 在预扣之前就被拒绝
const p26 = { '720p': '1.0584', '1080p': '2.6194', '2160p': '4.2182', '720p 有参考': '1.1424', '1080p 有参考': '3.458', '2160p 有参考': '5.46' }
assert.throws(() => pickVideoVariant(p26, parseSeedanceRequest({ model: 'm', prompt: 'x', resolution: '480p' })), /480p 没有对应价格/)
assert.equal(pickVideoVariant(p26, parseSeedanceRequest({ model: 'm', prompt: 'x', resolution: '4k' })), '2160p')
// 上游配置校验：refLimits 只能是 image/video/audio/total 的 0–100 整数
assert.equal(validRefLimits(r26), true)
assert.equal(validRefLimits({ image: -1 }), false)
assert.equal(validRefLimits({ pictures: 3 }), false)
assert.equal(validRefLimits({ video: 2.5 }), false)
assert.equal(validRefLimits([1]), false)
console.log('生视频计费规则（视频参考/最少 5 秒/时长范围/参考素材上限/无 480p）与 Seedance 格式转换通过')
