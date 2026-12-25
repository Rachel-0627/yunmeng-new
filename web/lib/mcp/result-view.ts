/**
 * 对话里直接显示图片、播放视频和音频的小窗（MCP Apps 标准，ui:// 资源）。Codex 桌面版等支持的客户端会把它嵌在对话里；
 * 不支持的客户端忽略它，仍能看到文字、预览图和链接。
 * 小窗不发请求、不带密钥：图片用工具结果里自带的预览图，视频、音频用签名链接播放（只放行本站域名）。
 * 客户端可能按地址缓存小窗内容，改了 HTML 就换一个新地址；旧地址继续可读，给还没重启的客户端用。
 */
import { apiOrigin } from '../connect/origin'

export const RESULT_VIEW_URI = 'ui://yunmeng/result-2.html'
const OLD_URIS = ['ui://yunmeng/result.html']
export const RESULT_VIEW_MIME = 'text/html;profile=mcp-app'
/** 写在工具上：调用后用小窗显示结果。 */
export const RESULT_VIEW_META = { ui: { resourceUri: RESULT_VIEW_URI }, 'openai/ui': { preferredModelDisplayMode: 'inline' } }
const RESOURCE = { uri: RESULT_VIEW_URI, name: '生成结果', mimeType: RESULT_VIEW_MIME }

const HTML = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
:root{color-scheme:light dark}body{margin:0;font:14px/1.6 system-ui,sans-serif}
#box{display:flex;flex-wrap:wrap;gap:12px}figure{margin:0;max-width:100%}
img,video{display:block;max-width:100%;max-height:480px;border-radius:12px}video{width:640px;background:#000}audio{display:block;width:480px;max-width:100%}
button{margin-top:6px;padding:4px 12px;border:1px solid #8886;border-radius:8px;background:none;color:inherit;font:inherit;cursor:pointer}p{margin:0;opacity:.75}
</style><div id="box"></div><script>
(()=>{
const box=document.getElementById('box'),send=m=>parent.postMessage({jsonrpc:'2.0',...m},'*');let id=1,canOpen=false,last=null
const el=(tag,props)=>Object.assign(document.createElement(tag),props)
const size=()=>send({method:'ui/notifications/size-changed',params:{width:document.documentElement.scrollWidth,height:Math.ceil(document.body.getBoundingClientRect().height)}})
const button=(text,url)=>canOpen&&url?[el('button',{textContent:text,onclick:()=>send({id:++id,method:'ui/open-link',params:{url}})})]:[]
const card=(...nodes)=>{const f=el('figure',{});f.append(...nodes);box.append(f)}
function show(r){
  last=r;box.textContent=''
  const blocks=Array.isArray(r.content)?r.content:[],text=blocks.filter(b=>b.type==='text').map(b=>b.text).join('\\n')
  const links=kind=>text.match(new RegExp('https?://[^\\\\s()]+/v1/'+kind+'/file/[\\\\w.-]+','g'))||[]
  const pics=links('images'),clip=links('videos')[0],sound=links('audio')[0]
  blocks.filter(b=>b.type==='image'&&/^image\\/(jpeg|png|webp)$/.test(b.mimeType)).forEach((b,i)=>card(el('img',{alt:'生成的图片',onload:size,src:'data:'+b.mimeType+';base64,'+b.data}),...button('查看原图',b._meta&&b._meta['yunmeng/url']||pics[i])))
  if(clip){const v=el('video',{controls:true,playsInline:true,preload:'metadata',src:clip});v.onloadedmetadata=size;v.onerror=()=>{v.replaceWith(el('p',{textContent:'视频暂时放不出来，可能已超过 24 小时的保存期。'}));size()};card(v,...button('下载视频',clip+'?download=1'))}
  if(sound){const a=el('audio',{controls:true,preload:'metadata',src:sound});a.onloadedmetadata=size;a.onerror=()=>{a.replaceWith(el('p',{textContent:'音频暂时放不出来，请用对话里的链接打开。超过 24 小时的音频已删除。'}));size()};card(a,...button('下载音频',sound+'?download=1'))}
  if(!box.childElementCount)box.append(el('p',{textContent:r.isError?'没有生成结果，原因见对话。':pics.length?'图片已生成，请用对话里的链接查看。':text.includes('还在生成')?'正在生成…':'结果见对话。'}))
  size()
}
addEventListener('message',e=>{
  if(e.source!==parent)return
  const m=e.data||{}
  if(m.id===1&&m.result){canOpen=!!(m.result.hostCapabilities&&m.result.hostCapabilities.openLinks);send({method:'ui/notifications/initialized',params:{}});if(last)show(last)}
  else if(m.method==='ui/notifications/tool-result')show(m.params||{})
  else if(m.method&&m.id!==undefined)send({id:m.id,result:{}})
})
send({id:1,method:'ui/initialize',params:{protocolVersion:'2026-01-26',appInfo:{name:'yunmeng-result',version:'1.0.0'},appCapabilities:{availableDisplayModes:['inline']}}})
})()
</script></html>`

export const listResultView = () => ({ resources: [RESOURCE] })
export const readResultView = (uri: unknown) => typeof uri !== 'string' || (uri !== RESULT_VIEW_URI && !OLD_URIS.includes(uri)) ? null : { contents: [{ uri, mimeType: RESULT_VIEW_MIME, text: HTML, _meta: { ui: { csp: { resourceDomains: [apiOrigin()] }, prefersBorder: false } } }] }
