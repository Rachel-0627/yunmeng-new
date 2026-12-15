import assert from 'node:assert/strict'
import { readSse,encodeSse } from '../lib/gateway/sse'
import { StreamUsage } from '../lib/gateway/stream-usage'
import { parseStream } from '../lib/gateway/stream-request'
const alias='upstream',model='public'
const frame=(data:unknown,event:string|null=null)=>({event,data:typeof data==='string'?data:JSON.stringify(data)})
const open=(choices:unknown[],usage:unknown=null)=>frame({id:'one',object:'chat.completion.chunk',model:alias,choices,usage})
const delta=open([{index:0,delta:{content:'你好'},finish_reason:null}])
const stop=open([{index:0,delta:{},finish_reason:'stop'}])
const usage=open([],{prompt_tokens:1500,completion_tokens:200,prompt_tokens_details:{cached_tokens:500}})
const done=frame('[DONE]')
const a=(type:string,extra:object={})=>frame({type,...extra},type)
const start=a('message_start',{message:{id:'a',model:alias,content:[],usage:{input_tokens:1000,output_tokens:1,cache_read_input_tokens:500,cache_creation_input_tokens:100}}})
const tail=a('message_delta',{delta:{stop_reason:'end_turn'},usage:{output_tokens:200}})
async function main(){
 const p=parseStream({model,messages:[{role:'user',content:'hi'}],max_tokens:100,stream:true,stream_options:{include_usage:false}},'openai')
 assert.deepEqual(p.payload.stream_options,{include_usage:true})
 assert.throws(()=>parseStream({model,stream:false},'openai'))
 const wire=new TextEncoder().encode(': ping\r\n\r\ndata: {"text":"你好",\r\ndata: "n":1}\r\n\r\n')
 const body=new ReadableStream<Uint8Array>({start(c){for(const b of wire)c.enqueue(Uint8Array.of(b));c.close()}})
 const frames=[];for await(const f of readSse(body,new AbortController().signal))frames.push(f)
 assert.deepEqual(JSON.parse(frames[0].data),{text:'你好',n:1})
 assert.equal(new TextDecoder().decode(encodeSse(frames[0])),'data: {"text":"你好",\ndata: "n":1}\n\n')
 const m=new StreamUsage('openai',alias,model)
 assert.equal(JSON.parse(m.accept(delta)!.data).model,model)
 for(const f of [stop,usage,done])assert.equal(m.accept(f),null)
 assert.deepEqual(m.complete().usage,{input:1000,output:200,cacheRead:500,cacheWrite:0})
 assert.equal(m.complete().terminal.length,3)
 assert.throws(()=>m.accept(delta),/终止/)
 for(const bad of [[delta,stop,done],[delta,usage,done],[delta,stop,usage],[delta,stop,usage,usage,done]]){
  assert.throws(()=>{const x=new StreamUsage('openai',alias,model);for(const f of bad)x.accept(f);x.complete()})
 }
 const anth=new StreamUsage('anthropic',alias,model)
 assert.equal(JSON.parse(anth.accept(start)!.data).message.model,model)
 for(const f of [a('content_block_start',{index:0,content_block:{type:'text',text:''}}),a('content_block_delta',{index:0,delta:{type:'text_delta',text:'你好'}}),a('content_block_stop',{index:0})])assert.ok(anth.accept(f))
 assert.equal(anth.accept(tail),null);assert.equal(anth.accept(a('message_stop')),null)
 assert.deepEqual(anth.complete().usage,{input:1000,output:200,cacheRead:500,cacheWrite:100})
 const invalid=new StreamUsage('anthropic',alias,model);invalid.accept(start);assert.throws(()=>invalid.accept(a('message_stop')))
 const broken=new ReadableStream<Uint8Array>({start(c){c.enqueue(new TextEncoder().encode('data: unfinished'));c.close()}})
 await assert.rejects(async()=>{for await(const _ of readSse(broken,new AbortController().signal)){}},/未完整/)
 console.log('SSE fragmented UTF-8, CRLF, multiline, protocol sequence and terminal usage passed')
}
main().catch(e=>{console.error(e);process.exit(1)})
