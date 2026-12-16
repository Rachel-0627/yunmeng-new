import { normalizePrices, type CnyPrices } from './cny'
export const CATEGORIES=['Claude','GPT','Gemini','国产模型','其他'] as const
export type Category=typeof CATEGORIES[number]
export function categoryOf(modelId:string):Category{
 const id=modelId.toLowerCase().split('/').at(-1)??''
 if(id.startsWith('claude'))return 'Claude'
 if(/^(gpt|o[134](?:-|$)|codex)/.test(id))return 'GPT'
 if(id.startsWith('gemini'))return 'Gemini'
 if(/^(deepseek|glm|kimi|qwen|doubao|hunyuan|ernie|minimax|moonshot|yi-)/.test(id))return '国产模型'
 return '其他'
}
export type CatalogRow={modelId:string;displayName:string;priceVersion:number;publicPreviewVersion:number|null;status?:string;sellInputCny:string|null;sellOutputCny:string|null;sellCacheReadCny:string|null;sellCacheWriteCny:string|null}
export type PublicPrice={modelId:string;displayName:string;category:Category;prices:CnyPrices;version:number;status:'preview'|'on_sale'}
/** 在售模型（status=active）自动公开；未在售的只在后台点了「公开价格预览」且版本一致时公开。 */
export function publicPrice(r:CatalogRow):PublicPrice|null{
 const onSale=r.status==='active'
 if(r.priceVersion<1||(!onSale&&r.publicPreviewVersion!==r.priceVersion)||r.sellInputCny===null||r.sellOutputCny===null)return null
 try{return {modelId:r.modelId,displayName:r.displayName,category:categoryOf(r.modelId),prices:normalizePrices({input:r.sellInputCny,output:r.sellOutputCny,cacheRead:r.sellCacheReadCny,cacheWrite:r.sellCacheWriteCny}),version:r.priceVersion,status:onSale?'on_sale':'preview'}}
 catch{return null}
}
export function displayRate(rate:string|null){return rate===null?'—':('¥'+rate.replace(/(\.\d*?[1-9])0+$/,'$1').replace(/\.0+$/,''))}
