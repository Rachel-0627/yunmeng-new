import assert from 'node:assert/strict'
import { createXlsx,readXlsx } from '../lib/pricing/excel/xlsx'
import { validateSheet } from '../lib/pricing/excel/validate'
import { assessReadiness } from '../lib/pricing/excel/readiness'
const rows=validateSheet(readXlsx(createXlsx([
 ['模型 ID','输入价格（元/百万 Token）','输出价格（元/百万 Token）','缓存读取价格（元/百万 Token）','缓存写入价格（元/百万 Token）'],
 ['Claude'],['claude-fixture','11','55','1.1','13.75'],
 ['GPT'],['gpt-fixture','1.47','7.33','0',''],
 ['Gemini'],['gemini-fixture','2.72','13.61','0.14','—'],
 ['国产模型'],['deepseek-fixture','5.67','17.02','0.19','5.67']
])))
assert.equal(rows.length,4)
assert.equal(assessReadiness(rows,[]).blocked,4)
const m={modelId:'claude-fixture',productGroup:'claude-test',provider:'fixture',origin:'https://example.com',upstreamGroup:'fixture-group',upstreamModel:'fixture-alias',channelId:1,protocol:'anthropic',authStyle:'x-api-key',credentialRef:'YUNMENG_ROUTE_KEY_FIXTURE',costs:{input:'6',output:'30',cacheRead:'0.6',cacheWrite:'7.5'},evidence:'fixture only',maxPromptTokens:10000,maxOutputTokens:100}
const ready=assessReadiness(rows,[m])
assert.equal(ready.readyForManualTest,1);assert.equal(ready.blocked,3);assert.equal(ready.realCalls,0)
assert.equal(ready.rows[0].targetMet,true)
assert.equal(assessReadiness(rows,[{...m,upstreamGroup:'pending'}]).blocked,4)
assert.equal(assessReadiness(rows,[{...m,costs:{...m.costs,output:'56'}}]).blocked,4)
assert.equal(assessReadiness(rows,[{...m,costs:{...m.costs,cacheRead:null}}]).blocked,4)
assert.equal(assessReadiness(rows,[{...m,credentialRef:'not-a-reference'}]).blocked,4)
assert.throws(()=>assessReadiness(rows,[m,m]),/重复/)
assert.throws(()=>assessReadiness(rows,[{...m,modelId:'unknown'}]),/不在/)
assert.throws(()=>assessReadiness(rows,[{...m,key:'secret'}]))
assert.equal('credentialRef' in ready.rows[0],false)
assert.equal('costs' in ready.rows[0],false)
console.log('2E offline price workbook and explicit route readiness passed; no upstream calls')
