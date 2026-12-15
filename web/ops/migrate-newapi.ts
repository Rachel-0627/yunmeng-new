/** 默认仅演练；apply 仅本机隔离目标，必须提供同一演练指纹。 */
import postgres from 'postgres'
import { migrateNewapi } from '../lib/migrate/newapi'
import { resolveDatabaseUrl } from '../lib/db/dev-url'
async function main(){
 const raw=process.env.NEWAPI_DATABASE_URL
 const quota=process.env.NEWAPI_QUOTA_PER_YUAN
 if(!raw||!quota||!/^\d{1,10}$/.test(quota))throw new Error('必须配置只读 NEWAPI_DATABASE_URL 和已核实 NEWAPI_QUOTA_PER_YUAN')
 const sourceUrl=new URL(raw),targetUrl=new URL(resolveDatabaseUrl())
 if(sourceUrl.hostname===targetUrl.hostname&&sourceUrl.port===targetUrl.port&&sourceUrl.pathname===targetUrl.pathname)throw new Error('源目标不能为同一数据库')
 const args=process.argv.slice(2),apply=args[0]==='--apply'
 if(args.length&&!(apply&&args.length===2&&/^[a-f0-9]{64}$/.test(args[1])))throw new Error('用法：npm run migrate:newapi -- [--apply PLAN_HASH]')
 if(apply&&process.env.YUNMENG_DEPLOY_MODE==='production')throw new Error('本版禁止生产 apply')
 const source=postgres(raw,{max:1,onnotice:()=>{}})
 try{
  const result=await migrateNewapi(source,{apply,quotaPerYuan:Number(quota),expectedPlan:args[1]})
  console.log(JSON.stringify(result,null,2))
  if(result.blockedUsers)process.exitCode=2
 }finally{await source.end()}
}
main().catch(()=>{console.error('迁移未完成：请核对数据库权限、额度比例、阻塞记录及演练指纹；未输出用户凭据。');process.exitCode=1})
