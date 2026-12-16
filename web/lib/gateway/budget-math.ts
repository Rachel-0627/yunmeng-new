import { normalizePrices, type PriceSnapshot } from '../pricing/cny'
/** 计价上限以最贵的输入类型估算，向上取整；不以客户端预计成本为准。 */
export function maxCharge(snapshot:PriceSnapshot,maxInput:number,maxOutput:number):number{
 if(!Number.isSafeInteger(maxInput)||maxInput<1||maxInput>10000000||!Number.isSafeInteger(maxOutput)||maxOutput<1||maxOutput>10000000||snapshot.maxPromptTokens===null||maxInput>snapshot.maxPromptTokens)throw new Error('Token 预算超出已验证上限')
 const p=normalizePrices(snapshot.prices)
 const scale=(v:string)=>BigInt(v.replace('.',''))
 const worst=[p.input,p.cacheRead,p.cacheWrite].filter((v):v is string=>v!==null).map(scale).reduce((a,b)=>a>b?a:b)
 const numerator=worst*BigInt(maxInput)+scale(p.output)*BigInt(maxOutput)
 const micro=(numerator+BigInt(999999))/BigInt(1000000)
 if(micro>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('预算金额超过安全范围')
 return Number(micro)
}
