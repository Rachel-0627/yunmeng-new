/** 私有映射文件仅本机读取；默认 dry-run。禁止把旧站 token 或映射上传公共 CI。 */
import postgres from 'postgres'
import { readFile,stat } from 'node:fs/promises'
import { migrateNewapiKeys } from '../lib/migrate/newapi-keys'
import { resolveDatabaseUrl } from '../lib/db/dev-url'
async function main(){
 const raw=process.env.NEWAPI_DATABASE_URL,file=process.env.NEWAPI_KEY_MAPPING_FILE
 if(!raw||!file)throw new Error('缺少只读源库或映射文件')
 const args=process.argv.slice(2),apply=args[0]==='--apply'
 if(args.length&&!(apply&&args.length===2&&/^[a-f0-9]{64}$/.test(args[1])))throw new Error('参数错误')
 if(apply&&process.env.YUNMENG_DEPLOY_MODE==='production')throw new Error('禁止生产 apply')
 const src=new URL(raw),dst=new URL(resolveDatabaseUrl())
 if(src.hostname===dst.hostname&&src.port===dst.port&&src.pathname===dst.pathname)throw new Error('源与目标不能相同')
 if((await stat(file)).size>1024*1024)throw new Error('映射文件过大')
 const mapping:unknown=JSON.parse(await readFile(file,'utf8'))
 const source=postgres(raw,{max:1,onnotice:()=>{}})
 try{const report=await migrateNewapiKeys(source,{mapping,apply,expectedPlan:args[1]});console.log(JSON.stringify(report,null,2));if(report.blocked)process.exitCode=2}
 finally{await source.end()}
}
main().catch(()=>{console.error('密钥迁移未完成：检查旧库版本、映射、权限或演练指纹；不输出密钥。');process.exitCode=1})
