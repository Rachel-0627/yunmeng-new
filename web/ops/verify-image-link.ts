/** 生图链接转发：加密 token 往返、防篡改、过期、只改写上游同源链接。 */
import assert from 'node:assert/strict'
process.env.AUTH_SECRET ??= 'verify-image-link-secret'
import { sealImageLink, openImageLink, rewriteImageUrls, IMAGE_LINK_TTL_MS } from '../lib/gateway/image-link'
const path = '/ai-api/image-download?t=Mxo9QaWntHar_abc-123&x=1'
const t = sealImageLink(path, 'gpt-image-2-image2-1k')
assert.ok(!t.includes('zexi') && !Buffer.from(t, 'base64url').toString('latin1').includes('image-download'), 'token 不能露出上游路径')
assert.deepEqual(openImageLink(t), { path, modelId: 'gpt-image-2-image2-1k' })
const bad = t.slice(0, -2) + (t.endsWith('A') ? 'BB' : 'AA')
assert.equal(openImageLink(bad), null)
assert.equal(openImageLink('short'), null)
assert.equal(openImageLink(t, Date.now() + IMAGE_LINK_TTL_MS + 1000), null)
const { data, foreign } = rewriteImageUrls([{ url: 'https://zexitongxue.com' + path, revised_prompt: 'p' }, { url: 'https://cdn.other.com/a.png' }, { b64_json: 'xx' }], 'https://zexitongxue.com', 'm1', 'https://beta.yunmengapi.com/')
const d = data as Record<string, string>[]
assert.match(d[0].url, /^https:\/\/beta\.yunmengapi\.com\/v1\/images\/file\/[A-Za-z0-9_-]+$/)
assert.equal(d[0].revised_prompt, 'p')
assert.deepEqual(openImageLink(d[0].url.split('/').pop()!), { path, modelId: 'm1' })
assert.equal(d[1].url, 'https://cdn.other.com/a.png'); assert.equal(foreign, 1)
assert.deepEqual(d[2], { b64_json: 'xx' })
console.log('生图链接转发通过')
