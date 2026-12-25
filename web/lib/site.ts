/** 国内站配置；不引用海外生产域名或邮箱。 */
export const site={
 name:'云梦API',tagline:'统一模型入口 · 人民币计价',
 description:'云梦API 统一模型入口，人民币计价，兼容 OpenAI 与 Anthropic 接口。',
 domain:'yunmengapi.com',url:'https://yunmengapi.com',apiBaseUrl:'http://localhost:3000',
 supportEmail:'support@yunmengapi.com',legalEntity:'云梦API',
 nav:[{label:'模型价格',href:'/pricing'},{label:'接入说明',href:'/docs'},{label:'服务状态',href:'/status'}],
 legalNav:[] as {label:string;href:string}[],
 disclosure:'云梦API 是独立的第三方 API 网关，非模型厂商官方服务。',
 topupTiers:[] as {amount:number;label:string;popular?:boolean}[],
 minTopupUsd:0,
} as const
