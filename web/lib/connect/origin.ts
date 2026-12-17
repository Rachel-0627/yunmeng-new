import { env } from '@/lib/env'
/** 用户客户端连接的接口地址：YUNMENG_API_ORIGIN（独立 API 域名时）否则站点地址。 */
export const apiOrigin = () => (process.env.YUNMENG_API_ORIGIN || env.APP_URL).replace(/\/+$/, '')
