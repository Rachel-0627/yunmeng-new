/** 离线检查用户本地 XLSX；默认不输出价格、不连接数据库或上游。 */
import { open } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { readXlsx } from '../lib/pricing/excel/xlsx'
import { parseSheet } from '../lib/pricing/excel/validate'
import { assessReadiness } from '../lib/pricing/excel/readiness'
import { categoryOf } from '../lib/pricing/catalog'
async function readBounded(path:string,max:number){
 const file=await open(path,'r')
 try{
  const st=await file.stat();if(!st.isFile()||st.size<1||st.size>max)throw new Error('文件类型或大小不符合限制')
  const buffer=Buffer.alloc(max+1);let n=0
  while(n<buffer.length){const r=await file.read(buffer,n,buffer.length-n,null);if(!r.bytesRead)break;n+=r.bytesRead}
  if(n>max)throw new Error('文件大小超限')
  return buffer.subarray(0,n)
 }finally{await file.close()}
}
async function main(){
 const args=process.argv.slice(2)
 if(args.length!==1&&!(args.length===3&&args[1]==='--manifest'))throw new Error('用法: npm run check:local-prices -- /path/prices.xlsx [--manifest /path/routes.json]')
 if(!args[0].toLowerCase().endsWith('.xlsx'))throw new Error('仅支持 .xlsx')
 const bytes=await readBounded(args[0],1024*1024)
 const {rows,skipped}=parseSheet(readXlsx(bytes))
 const manifest=args[2]?JSON.parse((await readBounded(args[2],1024*1024)).toString('utf8')):[]
 const report=assessReadiness(rows,manifest)
 const categories:Record<string,number>={}
 for(const row of rows){const k=categoryOf(row.modelId);categories[k]=(categories[k]??0)+1}
 console.log(JSON.stringify({sha256:createHash('sha256').update(bytes).digest('hex'),categories,skippedNonTokenModels:skipped.map(s=>({row:s.row,modelId:s.modelId,reason:s.reason})),...report},null,2))
 if(report.blocked)process.exitCode=2
}
main().catch(()=>{console.error('检查失败：文件格式、表头、价格或渠道清单无效。请通过管理后台查看 Excel 行级校验详情；不要上传密钥。');process.exitCode=1})
