/** Strict, bounded XLSX reader; no formulas, macros or external relationships. */
import { unzipSync, zipSync, strToU8 } from 'fflate'
import { SaxesParser } from 'saxes'
import { posix } from 'node:path'
type Node = { name: string; attrs: Record<string,string>; text: string; children: Node[] }
const MAX_FILE = 1024 * 1024
const MAX_EXPANDED = 8 * 1024 * 1024
export const MAX_ROWS = 1000
function xml(bytes: Uint8Array): Node {
  const root: Node = { name: '#root', attrs:{}, text:'', children:[] }
  const stack = [root]
  let count = 0
  const parser = new SaxesParser({ xmlns:false })
  parser.on('doctype',()=>{throw new Error('禁止 XML DOCTYPE')})
  parser.on('error',e=>{throw e})
  parser.on('opentag',tag=>{
    if (++count > 40000 || stack.length > 40) throw new Error('Excel XML 结构过大')
    const n: Node = {name:tag.name.split(':').at(-1)!,attrs:tag.attributes,text:'',children:[]}
    stack[stack.length-1].children.push(n);stack.push(n)
  })
  parser.on('text',t=>{stack[stack.length-1].text+=t})
  parser.on('cdata',t=>{stack[stack.length-1].text+=t})
  parser.on('closetag',()=>{stack.pop()})
  parser.write(new TextDecoder('utf-8',{fatal:true}).decode(bytes)).close()
  if(root.children.length!==1)throw new Error('XML 格式无效')
  return root.children[0]
}
const child = (n:Node,name:string)=>n.children.find(c=>c.name===name)
const children = (n:Node,name:string)=>n.children.filter(c=>c.name===name)
function allText(n:Node):string {
  return n.name==='t'?n.text:n.children.filter(x=>x.name!=='rPh').map(allText).join('')
}
export type SheetRow = { row: number; cells: string[] }
/**
 * 默认只收单工作表、纯数值的表。firstSheet 用于多工作表、带公式的价格表（会员价格导入）：
 * 只读第一张可见工作表，公式取文件里存好的计算结果（不执行公式），算不出来的格子当作空。
 */
export function readXlsx(data: Uint8Array, { firstSheet = false } = {}): SheetRow[] {
  if(data.length<4||data.length>MAX_FILE||data[0]!==80||data[1]!==75)throw new Error('仅接受不超过 1MB 的 .xlsx 文件')
  let size=0,entries=0
  const names=new Set<string>()
  const zip=unzipSync(data,{filter:f=>{
    if(++entries>200||names.has(f.name)||f.name.includes('\\')||f.name.startsWith('/')||f.name.split('/').includes('..'))throw new Error('Excel 压缩结构无效')
    names.add(f.name)
    size+=f.originalSize
    if(size>MAX_EXPANDED||f.originalSize>MAX_EXPANDED||f.originalSize>Math.max(f.size,1)*500)throw new Error('Excel 解压后过大')
    if(/vbaProject|externalLinks|embeddings|\.bin$/i.test(f.name))throw new Error('不支持宏、外部链接或嵌入对象')
    return /\.xml$|\.rels$/.test(f.name)
  }})
  if(Object.values(zip).reduce((n,b)=>n+b.length,0)>MAX_EXPANDED)throw new Error('解压大小超限')
  const get=(path:string)=>{if(!zip[path])throw new Error('Excel 缺少必要文件: '+path);return xml(zip[path])}
  const book=get('xl/workbook.xml'), rels=get('xl/_rels/workbook.xml.rels')
  const sheets=children(child(book,'sheets')??book,'sheet')
  if((!firstSheet&&sheets.length!==1)||!sheets.length||sheets[0].attrs.state&&sheets[0].attrs.state!=='visible')throw new Error('请只保留一个可见的价格工作表')
  const rel=children(rels,'Relationship').find(x=>x.attrs.Id===sheets[0].attrs['r:id'])
  if(!rel||!rel.attrs.Type?.endsWith('/worksheet')||rel.attrs.TargetMode==='External')throw new Error('工作表关系无效')
  // 只读第一张表时，其他工作表里的网页链接不影响，也不会去访问
  if(!firstSheet)for(const name of Object.keys(zip).filter(p=>p.endsWith('.rels'))){
    if(children(get(name),'Relationship').some(r=>r.attrs.TargetMode?.toLowerCase()==='external'))throw new Error('不支持外部链接')
  }
  const target=rel.attrs.Target
  if(!target||target.includes('\\')||target.includes('..'))throw new Error('工作表路径无效')
  const path=target.startsWith('/')?target.slice(1):posix.join('xl',target)
  if(!/^xl\/worksheets\/[\w.-]+\.xml$/.test(path))throw new Error('工作表路径无效')
  const sheet=get(path)
  if (children(child(sheet,'cols')??sheet,'col').some(c=>['1','true'].includes(c.attrs.hidden))) throw new Error('不支持隐藏列')
  const strings=zip['xl/sharedStrings.xml']?children(get('xl/sharedStrings.xml'),'si').map(allText):[]
  const sheetData=child(sheet,'sheetData')
  if(!sheetData)throw new Error('工作表缺少数据')
  const result:SheetRow[]=[];const seen=new Set<number>()
  for(const row of children(sheetData,'row')){
    const index=Number(row.attrs.r)
    if(!Number.isInteger(index)||index<1||index>MAX_ROWS+50||seen.has(index)||['1','true'].includes(row.attrs.hidden))throw new Error('行号无效、重复、隐藏或超限')
    seen.add(index);const cells:string[]=[];const cols=new Set<number>()
    for(const c of children(row,'c')){
      if(!firstSheet&&child(c,'f'))throw new Error('第 '+index+' 行：公式不允许，请粘贴为数值')
      const ref=/^([A-Z]{1,2})(\d+)$/.exec(c.attrs.r??'')
      if(!ref||Number(ref[2])!==index)throw new Error('单元格地址无效')
      let col=0;for(const ch of ref[1])col=col*26+ch.charCodeAt(0)-64
      if(col>32||cols.has(col))throw new Error('列数超限或重复单元格')
      cols.add(col)
      const type=c.attrs.t??'n',v=child(c,'v')?.text??''
      let value=''
      if(type==='s'){if(!/^\d+$/.test(v)||strings[Number(v)]===undefined)throw new Error('共享字符串无效');value=strings[Number(v)]}
      else if(type==='inlineStr')value=allText(child(c,'is')??c)
      // Excel 以二进制浮点存数值（如 8.8 存为 8.800000000000001），按 15 位有效数字还原用户看到的值。
      else if(type==='n')value=v.trim()&&Number.isFinite(Number(v))?String(Number(Number(v).toPrecision(15))):v
      else if(type==='str')value=v
      else if(firstSheet&&(type==='e'||type==='b'))value=''
      else throw new Error('第 '+index+' 行：不支持的单元格类型')
      if(value.length>200){if(!firstSheet)throw new Error('单元格内容过长');value=value.slice(0,200)}
      cells[col-1]=value.trim()
    }
    result.push({row:index,cells:Array.from(cells,x=>x??'')})
  }
  return result.sort((a,b)=>a.row-b.row)
}
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const rn='http://schemas.openxmlformats.org/package/2006/relationships'
const od='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const esc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
/** 真正的 XLSX 模板与测试夹具；只包含五列文本，不包含公式。 */
export function createXlsx(rows:string[][]):Uint8Array {
  const files:Record<string,Uint8Array>={}
  const add=(p:string,s:string)=>{files[p]=strToU8('<?xml version="1.0" encoding="UTF-8"?>'+s)}
  add('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
  add('_rels/.rels','<Relationships xmlns="'+rn+'"><Relationship Id="rId1" Type="'+od+'/officeDocument" Target="xl/workbook.xml"/></Relationships>')
  add('xl/workbook.xml','<workbook xmlns="'+ns+'" xmlns:r="'+od+'"><sheets><sheet name="价格" sheetId="1" r:id="rId1"/></sheets></workbook>')
  add('xl/_rels/workbook.xml.rels','<Relationships xmlns="'+rn+'"><Relationship Id="rId1" Type="'+od+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
  add('xl/worksheets/sheet1.xml','<worksheet xmlns="'+ns+'"><sheetData>'+rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((s,j)=>'<c r="'+String.fromCharCode(65+j)+(i+1)+'" t="inlineStr"><is><t>'+esc(s)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>')
  return zipSync(files)
}
