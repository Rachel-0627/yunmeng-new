/** 国内开发站配置；不引用海外生产域名或邮箱。 */
export const site={
 name:'云梦API',tagline:'统一模型入口 · 人民币计价',
 description:'云梦API 国内站开发预览，提供独立模型人民币价格与账本管理。',
 domain:'localhost',url:'http://localhost:3000',apiBaseUrl:'http://localhost:3000',
 supportEmail:'',legalEntity:'云梦API',
 nav:[{label:'模型价格',href:'/pricing'},{label:'接入说明',href:'/docs'},{label:'服务状态',href:'/status'}],
 legalNav:[] as {label:string;href:string}[],
 disclosure:'云梦API 为独立第三方 API 网关开发项目，非模型厂商官方服务。当前不开放真实调用与充值。',
 topupTiers:[] as {amount:number;label:string;popular?:boolean}[],
 minTopupUsd:0,
} as const
