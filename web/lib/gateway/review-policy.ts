/** 模拟人工对账策略。等待超过最长模拟请求时限，避免与仍在执行的请求竞争。 */
export type ReviewProof={actorId:string;evidence:string}
export function validateReviewProof(proof:ReviewProof){
 if(!proof.actorId||typeof proof.evidence!=='string'||!/^[-a-zA-Z0-9_:.\/]{8,160}$/.test(proof.evidence))throw new Error('请填写 8–160 字符的外部对账凭证编号，不得填写密钥或完整请求内容')
 return proof.evidence
}
export function assertReviewable(b:{status:string;updatedAt:Date;route?:{mode:string}|null},now=Date.now()){
 if(b.status!=='review'||b.route?.mode!=='mock'||now-b.updatedAt.getTime()<120000)throw new Error('仅允许人工处理已等待两分钟的模拟待对账请求')
}
