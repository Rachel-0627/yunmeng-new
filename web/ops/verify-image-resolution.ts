/** 生图按分辨率计价的纯函数测试（不连库、不联网）。运行：tsx --conditions=react-server ops/verify-image-resolution.ts */
import assert from 'node:assert/strict'
import { billedResolution, imageDimensions, pricedByResolution, resolutionOf, resolveSize } from '../lib/gateway/image-resolution'

const all = { '1K': '0.2', '2K': '0.3', '4K': '0.4' }, only1k = { '1K': '0.2' }
assert.equal(pricedByResolution(all), true); assert.equal(pricedByResolution(only1k), true)
for (const p of [{ 标准: '0.2' }, { '1K': '0.2', hd: '0.3' }, {}]) assert.equal(pricedByResolution(p as Record<string, string>), false)

// 没写分辨率按 1K；写档位换成像素；写像素按总像素归档
const ok = (size: unknown, variant: string, exact: string) => assert.deepEqual(resolveSize(all, size), { variant, size: exact }, String(size))
ok(undefined, '1K', '1024x1024'); ok('auto', '1K', '1024x1024'); ok('', '1K', '1024x1024')
ok('2k', '2K', '2048x2048'); ok('4K', '4K', '2880x2880')
ok('1536x1024', '1K', '1536x1024'); ok('2048×1152', '2K', '2048x1152'); ok('2048x2048', '2K', '2048x2048')
ok('2880x2880', '4K', '2880x2880'); ok('3840x2160', '4K', '3840x2160'); ok('2160X3840', '4K', '2160x3840')
// 不支持的一律拒绝
for (const bad of ['4096x4096', '8K', '0x100', 'big', '1024', '1024x', '99999x99999']) assert.ok('error' in resolveSize(all, bad), bad)
assert.match(JSON.stringify(resolveSize(only1k, '3840x2160')), /不支持 4K/); assert.match(JSON.stringify(resolveSize(only1k, '2K')), /不支持 2K/)

// 边界
assert.equal(resolutionOf(2048, 1024), '1K'); assert.equal(resolutionOf(2049, 1024), '2K'); assert.equal(resolutionOf(2049, 2048), '4K'); assert.equal(resolutionOf(2881, 2880), null)

// 结算只降不升；读不出像素、或更低档没有价格时按下单档位
const d = (width: number, height: number) => ({ width, height })
assert.equal(billedResolution(all, '4K', d(1254, 1254)), '1K'); assert.equal(billedResolution(all, '4K', d(2048, 2048)), '2K'); assert.equal(billedResolution(all, '4K', d(3840, 2160)), '4K')
assert.equal(billedResolution(all, '1K', d(2880, 2880)), '1K'); assert.equal(billedResolution(all, '4K', d(5000, 5000)), '4K'); assert.equal(billedResolution(all, '4K', null), '4K')
assert.equal(billedResolution({ '4K': '1' }, '4K', d(1024, 1024)), '4K')

// 文件头
const png = Buffer.alloc(24); png.write('\x89PNG\r\n\x1a\n', 'latin1'); png.writeUInt32BE(3840, 16); png.writeUInt32BE(2160, 20)
assert.deepEqual(imageDimensions(png), d(3840, 2160))
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc4, 0, 3, 0, 0xff, 0xc2, 0, 17, 8, 0x08, 0x00, 0x04, 0x80, 3, 0, 0, 0, 0])
assert.deepEqual(imageDimensions(jpg), d(1152, 2048))
const webp = (kind: string) => { const b = Buffer.alloc(40); b.write('RIFF', 0, 'latin1'); b.write('WEBP' + kind, 8, 'latin1'); return b }
const x = webp('VP8X'); x.writeUIntLE(2047, 24, 3); x.writeUIntLE(1151, 27, 3); assert.deepEqual(imageDimensions(x), d(2048, 1152))
const l = webp('VP8 '); l.writeUInt16LE(1024, 26); l.writeUInt16LE(768, 28); assert.deepEqual(imageDimensions(l), d(1024, 768))
const ll = webp('VP8L'); ll.writeUInt32LE((1023 | (767 << 14)) >>> 0, 21); assert.deepEqual(imageDimensions(ll), d(1024, 768))
const gif = Buffer.alloc(10); gif.write('GIF89a', 'latin1'); gif.writeUInt16LE(512, 6); gif.writeUInt16LE(256, 8); assert.deepEqual(imageDimensions(gif), d(512, 256))
for (const bad of [Buffer.alloc(0), png.subarray(0, 12), Buffer.from('hello world, not an image')]) assert.equal(imageDimensions(bad), null)
console.log('✅ 生图分辨率归档、拒绝、降档和文件头解析通过')
