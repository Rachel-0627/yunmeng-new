import assert from 'node:assert/strict'
import { strictUsage } from '../lib/gateway/strict-usage'
const m='fixture'
assert.deepEqual(strictUsage({model:m,usage:{prompt_tokens:1500,completion_tokens:200,prompt_tokens_details:{cached_tokens:500}}},m,'openai'),{input:1000,output:200,cacheRead:500,cacheWrite:0})
assert.deepEqual(strictUsage({model:m,usage:{input_tokens:1000,output_tokens:200,cache_read_input_tokens:500,cache_creation_input_tokens:100}},m,'anthropic'),{input:1000,output:200,cacheRead:500,cacheWrite:100})
for(const u of [undefined,{}, {prompt_tokens:10}, {prompt_tokens:10,completion_tokens:-1},{prompt_tokens:10,completion_tokens:1.5},{prompt_tokens:10,completion_tokens:1,prompt_tokens_details:{cached_tokens:11}},{prompt_tokens:10,completion_tokens:1,input_tokens:1}])assert.throws(()=>strictUsage({model:m,usage:u},m,'openai'))
assert.throws(()=>strictUsage({model:'wrong',usage:{prompt_tokens:1,completion_tokens:1}},m,'openai'))
// 中转站镜像字段：两套字段名数值一致时接受，不一致仍拒绝
assert.deepEqual(strictUsage({model:m,usage:{prompt_tokens:3566,completion_tokens:5,input_tokens:3566,output_tokens:5,prompt_tokens_details:{cached_tokens:3563},input_tokens_details:null}},m,'openai'),{input:3,output:5,cacheRead:3563,cacheWrite:0})
for(const u of [{prompt_tokens:10,completion_tokens:1,input_tokens:9,output_tokens:1},{prompt_tokens:10,completion_tokens:1,output_tokens:2},{prompt_tokens:10,completion_tokens:1,cache_creation_input_tokens:4},{prompt_tokens:10,completion_tokens:1,input_tokens:'10'}])assert.throws(()=>strictUsage({model:m,usage:u},m,'openai'))
console.log('严格非流式用量解析通过')
