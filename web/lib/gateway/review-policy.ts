/**
 * 人工对账策略（模拟与真实线路）。
 * 转入「待对账」后需再等两分钟，避免与仍在收尾的请求竞争；
 * 真实线路的「在途」请求（pending）可能是长时间流式生成，超过 30 分钟未结束才允许转待对账。
 */
export type ReviewProof={actorId:string;evidence:string}
export const REVIEW_WAIT_MS=120000
export const REAL_STALE_PENDING_MS=30*60*1000
export function validateReviewProof(proof:ReviewProof){
 if(!proof.actorId||typeof proof.evidence!=='string'||!/^[-a-zA-Z0-9_:.\/]{8,160}$/.test(proof.evidence))throw new Error('请填写 8–160 字符的外部对账凭证编号，不得填写密钥或完整请求内容')
 return proof.evidence
}
const reviewableMode=(m?:string)=>m==='mock'||m==='real'
/** 什么时候可以人工处理：review 等两分钟；pending 模拟两分钟、真实 30 分钟。 */
export function reviewReadyAt(b:{status:string;updatedAt:Date;route?:{mode:string}|null}){
 const wait=b.status==='pending'&&b.route?.mode==='real'?REAL_STALE_PENDING_MS:REVIEW_WAIT_MS
 return b.updatedAt.getTime()+wait
}
export function assertReviewable(b:{status:string;updatedAt:Date;route?:{mode:string}|null},now=Date.now()){
 if(b.status!=='review'||!reviewableMode(b.route?.mode)||now<reviewReadyAt(b))throw new Error('仅允许人工处理已等待两分钟的待对账请求')
}
export function assertStalePending(b:{status:string;updatedAt:Date;route?:{mode:string}|null},now=Date.now()){
 if(b.status!=='pending'||!reviewableMode(b.route?.mode)||now<reviewReadyAt(b))throw new Error('请求未超时或不可转待对账')
}
