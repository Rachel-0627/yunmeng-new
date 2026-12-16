import { object,parseNonstream } from './nonstream-request'
import type { RouteProtocol } from './route-types'
export function parseStream(value:unknown,protocol:RouteProtocol){
 const b=object(value)
 if(b.stream!==true)throw new Error('必须指定 stream:true')
 const {stream:_stream,stream_options:options,...rest}=b
 if(options!==undefined){
  const o=object(options)
  if(protocol!=='openai'||Object.keys(o).some(k=>k!=='include_usage')||typeof o.include_usage!=='boolean')throw new Error('不支持的流式选项')
 }
 const p=parseNonstream({...rest,stream:false},protocol)
 return {...p,payload:{...p.payload,stream:true,...(protocol==='openai'?{stream_options:{include_usage:true}}:{})}}
}
