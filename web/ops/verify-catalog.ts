import assert from 'node:assert/strict'
import { categoryOf,publicPrice,displayRate } from '../lib/pricing/catalog'
assert.equal(categoryOf('claude-opus-5'),'Claude')
assert.equal(categoryOf('gpt-6.2-sol'),'GPT')
assert.equal(categoryOf('gemini-4-neon'),'Gemini')
assert.equal(categoryOf('deepseek-v4-pro'),'国产模型')
assert.equal(categoryOf('unknown'),'其他')
const row={modelId:'gpt-fixture',displayName:'GPT fixture',priceVersion:1,publicPreviewVersion:null,sellInputCny:'1.470000',sellOutputCny:'7.33',sellCacheReadCny:'0',sellCacheWriteCny:null}
assert.equal(publicPrice(row),null)
assert.equal(publicPrice({...row,publicPreviewVersion:1,priceVersion:2}),null)
const p=publicPrice({...row,publicPreviewVersion:1})!
assert.equal(p.status,'preview');assert.equal(p.prices.cacheWrite,null)
assert.equal(displayRate(p.prices.cacheRead),'¥0')
assert.equal(displayRate(p.prices.input),'¥1.47')
assert.equal(displayRate(null),'—')
assert.equal(publicPrice({...row,publicPreviewVersion:1,sellInputCny:'-1'}),null)
console.log('公开价格、分类、零价空值与版本隔离通过')
