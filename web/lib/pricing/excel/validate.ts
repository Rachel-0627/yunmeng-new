import { normalizeRate } from '../cny'
import { MAX_ROWS, type SheetRow } from './xlsx'
import type { ExcelRow } from './types'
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
function val(s:string,optional=false):string|null{
  if(optional&&(s===''||s==='-'||s==='—'||s.toLowerCase()==='n/a'||s==='不支持'))return null
  return normalizeRate(s)
}
export function validateSheet(sheet:SheetRow[]):ExcelRow[]{
  let columns:number[]|null=null;const rows:ExcelRow[]=[];const ids=new Set<string>()
  for(const {row,cells} of sheet){
    const nonempty=cells.filter(Boolean)
    if(!nonempty.length)continue
    if(nonempty.length===1&&groups.test(nonempty[0]))continue
    if(!columns){
      columns=aliases.map(a=>cells.findIndex(c=>a.includes(header(c))))
      if(columns.includes(-1)||new Set(columns).size!==5||nonempty.length!==5)throw new Error('第 '+row+' 行：表头需包含模型、输入价格、输出价格、缓存读取价格、缓存写入价格（人民币/百万 Token）')
      if(cells.some(c=>/usd|美元|美金|\$/.test(c.toLowerCase())))throw new Error('只接受人民币价格')
      continue
    }
    if(cells.some((c,i)=>c&&!columns!.includes(i)))throw new Error('第 '+row+' 行：存在未识别的额外列')
    const [modelId,input,output,cacheRead,cacheWrite]=columns.map(i=>cells[i]??'')
    if(!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,79}$/.test(modelId))throw new Error('第 '+row+' 行：模型 ID 无效')
    if(ids.has(modelId.toLowerCase()))throw new Error('第 '+row+' 行：重复模型 '+modelId)
    ids.add(modelId.toLowerCase())
    try{rows.push({row,modelId,prices:{input:val(input)!,output:val(output)!,cacheRead:val(cacheRead,true),cacheWrite:val(cacheWrite,true)}})}
    catch(e){throw new Error('第 '+row+' 行 '+modelId+'：'+(e instanceof Error?e.message:'价格无效'))}
    if(rows.length>MAX_ROWS)throw new Error('最多 '+MAX_ROWS+' 个模型')
  }
  if(!columns||!rows.length)throw new Error('未找到有效模型价格')
  return rows
}
