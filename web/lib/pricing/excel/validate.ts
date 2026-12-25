import { normalizeRate } from '../cny'
import { MAX_ROWS, type SheetRow } from './xlsx'
import type { ExcelRow, SkippedRow, UnitRow } from './types'
export const HEADERS=['模型','输入价格','输出价格','缓存读取价格','缓存写入价格']
const aliases=[
  ['模型','模型id','模型名称','model','modelid','modelname'],
  ['输入','输入价格','输入售价','input','inputprice','inputcny'],
  ['输出','输出价格','输出售价','output','outputprice','outputcny'],
  ['缓存读取','缓存读','缓存读取价格','缓存读价格','cacheread','cachereadprice','cachereadcny'],
  ['缓存写入','缓存写','缓存写入价格','缓存写价格','cachewrite','cachewriteprice','cachewritecny']
]
const header=(s:string)=>s.toLowerCase().replace(/[\s_\-]/g,'').replace(/[（(][^）)]*[）)]/g,'').replace(/元\/百万(?:token|tokens)?|cny\/1m/g,'')
const groups=/^(claude|gpt|gemini|国产|国产模型|claude系列|gpt系列|gemini系列|国内模型|云梦api模型价格表)$/i
const MODEL_ID=/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,79}$/
/** 「一、文本模型」「二、生图模型」这类分节标题。 */
const SECTION=/^[一二三四五六七八九十]+[、.．]/
/** 单格分类行：如 Anthropic Claude、国产模型。含空格或非 ASCII，不可能是模型 ID，避免把缺价格的模型行误当分类跳过。 */
const isLabel=(s:string)=>groups.test(s)||!MODEL_ID.test(s)
function val(s:string,optional=false):string|null{
  if(optional&&(s===''||s==='-'||s==='—'||s.toLowerCase()==='n/a'||s==='不支持'))return null
  return normalizeRate(s)
}
export type ParsedSheet={rows:ExcelRow[];skipped:SkippedRow[];unitRows:UnitRow[]}
/**
 * 解析价格表。支持两种布局：
 * 1) 模板：首个多列行即五列表头；
 * 2) 对外价目表：标题/说明/分节标题在前，Token 计价表之后还有按张、按秒、按条计价的分节。
 * 非 Token 计价分节不能写入现有四类费率，只作为 skipped 列出，绝不静默写入。
 */
export function parseSheet(sheet:SheetRow[]):ParsedSheet{
  let columns:number[]|null=null,section:string|null=null,tokenDone=false
  const rows:ExcelRow[]=[];const ids=new Set<string>();const skipped:SkippedRow[]=[];const skippedIds=new Set<string>()
  // 3D：非 Token 分节的表头（价格列 → 规格名）与解析出的按单位计价模型。
  let unitHeader:{price:{index:number;variant:string}[];name:number}|null=null
  const units=new Map<string,UnitRow>()
  for(const {row,cells} of sheet){
    const nonempty=cells.filter(Boolean)
    if(!nonempty.length)continue
    if(nonempty.length===1){
      const only=nonempty[0]
      if(SECTION.test(only)){
        // 只有按数量计价模型的表：表头后直接进入「元/秒」这类分节
        if(columns&&(rows.length||(/张|秒|条|千字符/.test(only)&&!/token/i.test(only))))tokenDone=true
        section=only;continue
      }
      // 表头前的标题、单位说明；Token 表内的分类行；后续分节里的说明行。
      if(!columns||tokenDone||isLabel(only)){
        if(!columns&&/usd|美元|美金|\$/i.test(only))throw new Error('第 '+row+' 行：只接受人民币价格')
        continue
      }
    }
    if(tokenDone){
      const id=cells[0]??''
      if(header(id)==='模型'){unitHeader=parseUnitHeader(cells);continue}
      if(id&&unitHeader)collectUnit(units,unitHeader,cells,row,section??'')
      if(!id||skippedIds.has(id))continue
      skippedIds.add(id)
      skipped.push({row,modelId:id,section:section??'',reason:'按张/秒/条计价，导入为按次计价草稿'})
      continue
    }
    if(!columns){
      columns=aliases.map(a=>cells.findIndex(c=>a.includes(header(c))))
      if(columns.includes(-1)||new Set(columns).size!==5||nonempty.length!==5)throw new Error('第 '+row+' 行：表头需包含模型、输入价格、输出价格、缓存读取价格、缓存写入价格（人民币/百万 Token）')
      if(cells.some(c=>/usd|美元|美金|\$/.test(c.toLowerCase())))throw new Error('只接受人民币价格')
      if(section&&/张|秒|条|次/.test(section)&&!/token/i.test(section))throw new Error('第 '+row+' 行：分节「'+section+'」不是元/百万 Token 计价')
      continue
    }
    if(cells.some((c,i)=>c&&!columns!.includes(i)))throw new Error('第 '+row+' 行：存在未识别的额外列')
    const [modelId,input,output,cacheRead,cacheWrite]=columns.map(i=>cells[i]??'')
    if(!MODEL_ID.test(modelId))throw new Error('第 '+row+' 行：模型 ID 无效')
    if(ids.has(modelId.toLowerCase()))throw new Error('第 '+row+' 行：重复模型 '+modelId)
    ids.add(modelId.toLowerCase())
    try{rows.push({row,modelId,prices:{input:val(input)!,output:val(output)!,cacheRead:val(cacheRead,true),cacheWrite:val(cacheWrite,true)}})}
    catch(e){throw new Error('第 '+row+' 行 '+modelId+'：'+(e instanceof Error?e.message:'价格无效'))}
    if(rows.length>MAX_ROWS)throw new Error('最多 '+MAX_ROWS+' 个模型')
  }
  if(!columns||(!rows.length&&!units.size))throw new Error('未找到有效模型价格')
  // 同一模型不能既按 Token 导入又出现在其他计价分节。
  for(const s of skipped)if(ids.has(s.modelId.toLowerCase()))throw new Error('第 '+s.row+' 行：模型 '+s.modelId+' 同时出现在 Token 计价和其他计价分节')
  for(const u of units.values())if(ids.has(u.modelId.toLowerCase()))throw new Error('第 '+u.row+' 行：模型 '+u.modelId+' 同时出现在 Token 计价和其他计价分节')
  return {rows,skipped,unitRows:[...units.values()].filter(u=>Object.keys(u.prices).length>0)}
}
/** 非 Token 表头：「名称」列为显示名，含「价格」或形如 480p/720p/1080p 的列为价格列；「有参考」等附加说明并入规格名。 */
function parseUnitHeader(cells:string[]){
  const tag=cells.some(c=>/有参考/.test(c))?'有参考':''
  const price:{index:number;variant:string}[]=[]
  let name=-1
  cells.forEach((c,i)=>{
    if(i===0)return
    const h=c.replace(/\s+/g,' ').trim()
    if(/^名称/.test(h)){name=i;return}
    if(/价格|^\d{3,4}p|^[0-9]+k$/i.test(h)){
      let v=/价格/.test(h)?'标准':h.replace(/有参考/g,'').trim()
      if(tag)v=(v==='标准'?'':v+' ')+tag
      price.push({index:i,variant:v.trim()})
    }
  })
  return {price,name}
}
const UNIT_ID=/^[a-zA-Z0-9\u4e00-\u9fff][a-zA-Z0-9\u4e00-\u9fff._:/-]{0,79}$/
function collectUnit(units:Map<string,UnitRow>,h:{price:{index:number;variant:string}[];name:number},cells:string[],row:number,section:string){
  const id=cells[0].trim()
  if(!UNIT_ID.test(id))return
  const unit=/千字符/.test(section)?'kchar':/秒/.test(section)?'second':/张/.test(section)?'image':'request'
  const kind=/音频/.test(section)?'audio':/视频/.test(section)||unit==='second'?'video':/图/.test(section)||unit==='image'?'image':'other'
  const prices:Record<string,string>={}
  for(const p of h.price){
    const raw=(cells[p.index]??'').trim()
    if(!raw)continue
    let v:string;try{v=normalizeRate(raw)}catch{return}
    prices[p.variant]=v
  }
  if(!Object.keys(prices).length)return
  const current=units.get(id)
  if(current){
    for(const [k,v] of Object.entries(prices))if(current.prices[k]!==undefined&&current.prices[k]!==v)throw new Error('第 '+row+' 行：'+id+' 的规格「'+k+'」价格重复且不一致')
    Object.assign(current.prices,prices);return
  }
  units.set(id,{row,modelId:id,name:h.name>0?(cells[h.name]??'').trim().slice(0,60):'',kind,unit,prices,section})
}
export function validateSheet(sheet:SheetRow[]):ExcelRow[]{return parseSheet(sheet).rows}
