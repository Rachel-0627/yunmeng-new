/** 1D：只读本机隔离 new-api 模拟目录；不调用 test/update/status 等有副作用接口。 */
export type ChannelEvidence = { id: number; name: string; status: number; group: string; models: string; test_model?: string; test_time?: number; response_time?: number }
const MAX_CHANNELS = 2000
const csv = (value: string) => value.split(',').map(x=>x.trim()).filter(Boolean)
export function matchingChannels(channels: ChannelEvidence[], group: string, upstreamModel: string) {
  if (!group.trim() || group.includes(',') || !upstreamModel.trim()) throw new Error('请明确选择单一上游分组和模型 ID')
  return channels.filter(c=>c.status===1 && csv(c.group).includes(group) && csv(c.models).includes(upstreamModel))
}
export function requireSingleChannel(channels: ChannelEvidence[], group: string, upstreamModel: string, channelId: number, now=Date.now()) {
  const matches=matchingChannels(channels,group,upstreamModel)
  if(matches.length===0)throw new Error('上游分组没有启用且精确匹配的模型')
  if(matches.length!==1)throw new Error('存在多个可路由渠道；尚未完成逐渠道成本验证，禁止上架')
  const channel=matches[0]
  if(channel.id!==channelId)throw new Error('匹配渠道与指定渠道不一致')
  if(channel.test_model!==upstreamModel || !Number.isFinite(channel.test_time) || channel.test_time!*1000>now+60000 || now-channel.test_time!*1000>86400000 || !Number.isFinite(channel.response_time) || channel.response_time!<=0)throw new Error('缺少该模型 24 小时内的渠道测试记录')
  return channel
}
export async function readDevChannels():Promise<ChannelEvidence[]>{
  const raw=process.env.YUNMENG_DEV_CHANNEL_CATALOG_URL
  if(!raw)throw new Error('尚未配置独立模拟渠道目录')
  const u=new URL(raw)
  // 不使用 NEWAPI_BASE_URL 或生产 token；固定本机 mock 端口和路径。
  if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||u.port!=='55440'||u.pathname!=='/'||u.username||u.password||u.search||u.hash)throw new Error('1D 仅允许 http://127.0.0.1:55440/ 隔离模拟服务')
  const result:ChannelEvidence[]=[];const ids=new Set<number>()
  for(let page=1;page<=20;page++){
    const url=new URL('/api/channel/',u);url.searchParams.set('p',String(page));url.searchParams.set('page_size','100')
    const res=await fetch(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)})
    if(!res.ok)throw new Error('渠道目录读取失败')
    const raw=await res.text()
    if(raw.length>2_000_000)throw new Error('渠道目录响应过大')
    const body=JSON.parse(raw) as {success?:boolean;data?:{items?:unknown[];total?:number}}
    const items=body.data?.items,total=body.data?.total
    if(!body.success||!Array.isArray(items)||typeof total!=='number'||!Number.isSafeInteger(total)||total<0||total>MAX_CHANNELS||items.length>100)throw new Error('渠道目录响应不完整')
    for(const item of items){
      if(!item||typeof item!=='object')throw new Error('渠道记录无效')
      const c=item as ChannelEvidence
      if(!Number.isSafeInteger(c.id)||c.id<=0||ids.has(c.id)||typeof c.name!=='string'||typeof c.group!=='string'||typeof c.models!=='string'||!Number.isInteger(c.status))throw new Error('渠道记录无效或重复')
      ids.add(c.id);result.push({id:c.id,name:c.name,status:c.status,group:c.group,models:c.models,test_model:c.test_model,test_time:c.test_time,response_time:c.response_time})
    }
    if(result.length===total)return result
    if(!items.length||result.length>total)throw new Error('渠道目录分页不完整')
  }
  throw new Error('渠道目录分页超限')
}
