import assert from 'node:assert/strict'
import { chargeMicroCny, quoteCny, checkCnyMargin, normalizeRate, type PriceSnapshot } from '../lib/pricing/cny'
import { usageFromJson } from '../lib/gateway/usage'
const prices = { input:'11', output:'55', cacheRead:'1.1', cacheWrite:'13.75' }
const cost = { input:'6', output:'30', cacheRead:'0.6', cacheWrite:'7.5' }
const usage = { input:1000, output:200, cacheRead:500, cacheWrite:100 }
const snapshot: PriceSnapshot = { modelId:'fixture', version:1, prices, costGroup:'fixture', cost, maxPromptTokens:200000 }
assert.deepEqual(quoteCny(snapshot,usage), {revenueMicroCny:23925,costMicroCny:13050})
assert.equal(chargeMicroCny(prices,{input:0,output:0,cacheRead:1,cacheWrite:0}),1)
assert.equal(chargeMicroCny({...prices,input:'0.5'},{input:1,output:0,cacheRead:0,cacheWrite:0}),1)
assert.equal(chargeMicroCny({...prices,input:'0'},{input:1,output:0,cacheRead:0,cacheWrite:0}),0)
assert.throws(()=>chargeMicroCny({...prices,cacheRead:null},usage))
assert.throws(()=>chargeMicroCny(prices,{...usage,input:-1}))
assert.throws(()=>normalizeRate('1e3'))
assert.throws(()=>normalizeRate('-1'))
assert.throws(()=>quoteCny({...snapshot,maxPromptTokens:null},usage))
assert.throws(()=>quoteCny({...snapshot,maxPromptTokens:100},usage))
assert.equal(checkCnyMargin(prices,[cost]),null)
assert.match(checkCnyMargin(prices,[{...cost,output:'56'}])!,/output/)
assert.match(checkCnyMargin(prices,[])!,/缺少/)
assert.deepEqual(usageFromJson({usage:{prompt_tokens:1500,completion_tokens:200,prompt_tokens_details:{cached_tokens:500}}}).usage,{input:1000,output:200,cacheRead:500,cacheWrite:0})
assert.deepEqual(usageFromJson({usage:{input_tokens:1000,output_tokens:200,cache_read_input_tokens:500,cache_creation_input_tokens:100}}).usage,usage)
console.log('人民币独立计价测试通过')
