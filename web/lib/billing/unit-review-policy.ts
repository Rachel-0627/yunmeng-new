/** 图片最长 10 分钟；未知结果等待 15 分钟。已有上游视频任务的 pending 由补查处理。 */
export const UNIT_REVIEW_WAIT_MS=15*60*1000
export function unitReviewReady(c:{status:string;updatedAt:Date;upstreamJobId?:string|null},now=Date.now()){
 return (c.status==='review'||c.status==='pending'&&!c.upstreamJobId)&&now-c.updatedAt.getTime()>=UNIT_REVIEW_WAIT_MS
}
