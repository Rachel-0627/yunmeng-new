/** 仅基础文本 SSE；完整结束信号与可信用量均必需。终止帧暂存至成功结算。 */
import { object } from './nonstream-request'
import { strictUsage } from './strict-usage'
import type { TokenUsage } from './usage'
import type { RouteProtocol } from './route-types'
import type { SseFrame } from './sse'
const integer=(v:unknown)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0)throw new Error('用量或序号无效');return v}
export class StreamUsage {
 private ended=false
 private finished=false
 private used:TokenUsage|null=null
 private initial:Record<string,unknown>|null=null
 private openBlock:number|null=null
 private nextBlock=0
 private upstreamId:string|null=null
 private terminal:SseFrame[]=[]
 constructor(private protocol:RouteProtocol,private alias:string,private publicModel:string){}
 private hold(frame:SseFrame){this.terminal.push(frame)}
 accept(frame:SseFrame):SseFrame|null{
  if(this.ended)throw new Error('终止事件后仍有数据')
  if(this.protocol==='openai'){
   if(frame.event!==null)throw new Error('OpenAI SSE event 无效')
   if(frame.data==='[DONE]'){
    if(!this.finished||!this.used)throw new Error('缺少最终用量或结束原因')
    this.ended=true;this.hold(frame);return null
   }
   const b=object(JSON.parse(frame.data))
   if(b.error||b.model!==this.alias||typeof b.id!=='string'||!b.id||b.object!=='chat.completion.chunk')throw new Error('OpenAI 响应标识不匹配')
   if(this.upstreamId!==null&&this.upstreamId!==b.id)throw new Error('响应 ID 变化')
   this.upstreamId=b.id
   if(!Array.isArray(b.choices))throw new Error('choices 无效')
   const mapped={event:null,data:JSON.stringify({...b,model:this.publicModel})}
   if(b.choices.length===0){
    if(!this.finished||this.used||!b.usage)throw new Error('最终用量顺序无效')
    this.used=strictUsage(b,this.alias,'openai');this.hold(mapped);return null
   }
   if(this.finished||this.used||b.choices.length!==1||b.usage!=null)throw new Error('文本分片顺序无效')
   const c=object(b.choices[0]),d=object(c.delta)
   if(c.index!==0||Object.keys(d).some(k=>!['role','content'].includes(k))||(d.content!=null&&typeof d.content!=='string')||(d.role!=null&&d.role!=='assistant'))throw new Error('只支持单路文本 delta')
   if(c.finish_reason!=null){
    if(!['stop','length','content_filter'].includes(String(c.finish_reason)))throw new Error('不支持的结束原因')
    this.finished=true;this.hold(mapped);return null
   }
   return mapped
  }
  const b=object(JSON.parse(frame.data)),type=b.type
  if(typeof type!=='string'||frame.event!==type||type==='error')throw new Error('Anthropic 事件类型无效')
  if(type==='ping')return this.finished?null:frame
  if(type==='message_start'){
   if(this.initial||this.finished)throw new Error('重复 message_start')
   const m=object(b.message),u=object(m.usage)
   if(m.model!==this.alias||typeof m.id!=='string'||!m.id||!Array.isArray(m.content)||m.content.length)throw new Error('消息起始结构无效')
   this.initial={...u}
   strictUsage({model:this.alias,usage:u},this.alias,'anthropic')
   return {event:type,data:JSON.stringify({...b,message:{...m,model:this.publicModel}})}
  }
  if(!this.initial||this.finished&&type!=='message_stop')throw new Error('消息事件顺序无效')
  if(type==='content_block_start'){
   const block=object(b.content_block)
   if(this.openBlock!==null||integer(b.index)!==this.nextBlock||block.type!=='text'||typeof block.text!=='string')throw new Error('只支持文本块')
   this.openBlock=this.nextBlock++;return frame
  }
  if(type==='content_block_delta'){
   const d=object(b.delta)
   if(this.openBlock===null||integer(b.index)!==this.openBlock||d.type!=='text_delta'||typeof d.text!=='string')throw new Error('文本增量无效')
   return frame
  }
  if(type==='content_block_stop'){
   if(this.openBlock===null||integer(b.index)!==this.openBlock)throw new Error('文本块结束无效')
   this.openBlock=null;return frame
  }
  if(type==='message_delta'){
   const d=object(b.delta),u=object(b.usage)
   if(this.openBlock!==null||!['end_turn','max_tokens','stop_sequence','refusal'].includes(String(d.stop_reason)))throw new Error('消息结束原因无效')
   if(Object.keys(u).some(k=>!['output_tokens','input_tokens','cache_read_input_tokens','cache_creation_input_tokens'].includes(k)))throw new Error('不支持的增量用量')
   for(const k of ['input_tokens','cache_read_input_tokens','cache_creation_input_tokens'])if(k in u&&u[k]!==(this.initial[k]??0))throw new Error('输入用量发生变化')
   if(integer(u.output_tokens)<integer(this.initial.output_tokens))throw new Error('累计输出用量回退')
   this.used=strictUsage({model:this.alias,usage:{...this.initial,...u}},this.alias,'anthropic')
   this.finished=true;this.hold(frame);return null
  }
  if(type==='message_stop'){
   if(!this.finished||!this.used||this.openBlock!==null)throw new Error('缺少最终用量')
   this.ended=true;this.hold(frame);return null
  }
  throw new Error('不支持的 Anthropic 事件')
 }
 complete(){
  if(!this.ended||!this.used)throw new Error('流未正常结束')
  return {usage:this.used,terminal:this.terminal}
 }
}
