/** 真实请求最长 30 分钟；保守等待 35 分钟，模拟保留两分钟。 */
export const REAL_REVIEW_WAIT_MS=35*60*1000
export const MOCK_REVIEW_WAIT_MS=120000
export function reviewWaitMs(mode:unknown){return mode==='real'?REAL_REVIEW_WAIT_MS:MOCK_REVIEW_WAIT_MS}
export function reviewReady(b:{updatedAt:Date;dispatchedAt?:Date|null;route?:{mode:string}|null},now=Date.now()){
 const mode=b.route?.mode
 return (mode==='mock'||mode==='real')&&now-Math.max(b.updatedAt.getTime(),b.dispatchedAt?.getTime()??0)>=reviewWaitMs(mode)
}
export type ReviewProof={actorId:string;evidence:string}
export function validateReviewProof(proof:ReviewProof){
 if(!proof.actorId||typeof proof.evidence!=='string'||!/^[-a-zA-Z0-9_:.\/]{8,160}$/.test(proof.evidence))throw new Error('请填写 8–160 字符的外部对账凭证编号，不得填写密钥或完整请求内容')
 return proof.evidence
}
export function assertReviewable(b:{status:string;updatedAt:Date;dispatchedAt?:Date|null;route?:{mode:string}|null},now=Date.now()){
 if(b.status!=='review'||!reviewReady(b,now))throw new Error('仅允许已超过等待期的待对账请求（模拟两分钟，真实35分钟）')
}
