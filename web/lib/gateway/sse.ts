/** 有界 UTF-8 SSE 帧解析；支持跨网络分片、LF/CRLF、多行 data。 */
export type SseFrame={event:string|null;data:string}
export async function* readSse(body:ReadableStream<Uint8Array>,signal:AbortSignal,limits:{maxBytes:number;maxEvents:number;frameBytes:number}={maxBytes:2*1024*1024,maxEvents:10000,frameBytes:65536}):AsyncGenerator<SseFrame>{
 const reader=body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true})
 let bytes=0,buffer='',data:string[]=[],event:string|null=null,events=0
 const abort=()=>{void reader.cancel().catch(()=>{})}
 signal.addEventListener('abort',abort,{once:true})
 try{
  while(true){
   signal.throwIfAborted()
   const {value,done}=await reader.read()
   signal.throwIfAborted()
   if(done){buffer+=decoder.decode();if(buffer||data.length||event!==null)throw new Error('SSE 帧未完整结束');return}
   bytes+=value.byteLength
   if(bytes>limits.maxBytes)throw new Error('SSE 响应过大')
   buffer+=decoder.decode(value,{stream:true})
   let nl:number
   while((nl=buffer.indexOf('\n'))>=0){
    let line=buffer.slice(0,nl);buffer=buffer.slice(nl+1)
    if(line.endsWith('\r'))line=line.slice(0,-1)
    if(line.includes('\r')||line.length>limits.frameBytes)throw new Error('SSE 行无效')
    if(!line){
     if(data.length){
      if(++events>limits.maxEvents)throw new Error('SSE 事件过多')
      const frame={event,data:data.join('\n')};data=[];event=null
      yield frame
     }else if(event!==null)throw new Error('SSE 缺少 data')
     continue
    }
    if(line.startsWith(':'))continue
    const colon=line.indexOf(':'),key=colon<0?line:line.slice(0,colon)
    const v=colon<0?'':line.slice(colon+1).replace(/^ /,'')
    if(key==='data'){data.push(v);if(data.reduce((n,x)=>n+x.length+1,0)>limits.frameBytes)throw new Error('SSE 帧过大')}
    else if(key==='event'&&event===null&&/^[a-z_][a-z_.]{0,80}$/.test(v))event=v
    else if(key==='id'||key==='retry')continue
    else throw new Error('SSE 不支持的字段')
   }
   if(buffer.length>limits.frameBytes)throw new Error('SSE 行过大')
  }
 }finally{signal.removeEventListener('abort',abort);try{await reader.cancel()}catch{}reader.releaseLock()}
}
export function encodeSse(frame:SseFrame){
 return new TextEncoder().encode((frame.event?'event: '+frame.event+'\n':'')+frame.data.split('\n').map(line=>'data: '+line).join('\n')+'\n\n')
}
