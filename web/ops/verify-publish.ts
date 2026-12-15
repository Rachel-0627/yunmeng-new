import assert from 'node:assert/strict'
import { evaluatePublish } from '../lib/pricing/publish-guard'
import type { ChannelEvidence } from '../lib/newapi/model-availability'
const now=Date.now(),ch:ChannelEvidence={id:8,name:'fixture',status:1,group:'test-gpt,other',models:'model-a,model-b',test_model:'model-a',test_time:Math.floor(now/1000),response_time:50}
const prices={input:'11',output:'55',cacheRead:'1.1',cacheWrite:null}
const costs={input:'6',output:'30',cacheRead:'0.6',cacheWrite:null}
const base={prices,costs,version:1,contextWindow:200000,maxPromptTokens:10000,productGroup:'gpt',upstreamGroup:'test-gpt',upstreamModel:'model-a',channelId:8,channels:[ch],now}
assert.equal(evaluatePublish(base).channelId,8)
assert.equal(evaluatePublish(base).targetMet,true)
assert.throws(()=>evaluatePublish({...base,channels:[{...ch,status:2}]}),/没有启用/)
assert.throws(()=>evaluatePublish({...base,upstreamModel:'model'}),/精确/)
assert.throws(()=>evaluatePublish({...base,upstreamGroup:'test'}),/精确/)
assert.throws(()=>evaluatePublish({...base,channels:[ch,{...ch,id:9}]}),/多个/)
assert.throws(()=>evaluatePublish({...base,channels:[{...ch,test_model:'model-b'}]}),/测试记录/)
assert.throws(()=>evaluatePublish({...base,channels:[{...ch,test_time:1}]}),/测试记录/)
assert.throws(()=>evaluatePublish({...base,channelId:9}),/不一致/)
assert.throws(()=>evaluatePublish({...base,costs:{...costs,output:'56'}}),/毛利/)
assert.throws(()=>evaluatePublish({...base,costs:{...costs,cacheRead:null}}),/成本未知/)
assert.throws(()=>evaluatePublish({...base,costs:{...costs,cacheWrite:'1'}}),/缓存能力/)
assert.throws(()=>evaluatePublish({...base,maxPromptTokens:null}),/上限/)
assert.throws(()=>evaluatePublish({...base,productGroup:'unassigned'}),/分配/)
console.log('渠道精确匹配、启用状态、测试证据、成本与毛利预检通过')
