/** 1A 专用：拒绝任何生产、旧站或非隔离数据库连接。 */
export function requireCnyDevDatabaseUrl(raw: string | undefined): string {
  if (!raw) throw new Error('请配置 YUNMENG_CNY_DEV_DATABASE_URL')
  const url = new URL(raw)
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.pathname !== '/yunmeng_cny_dev' ||
      !url.port || url.search || url.hash) {
    throw new Error('1A 只允许显式端口的本机独立数据库 yunmeng_cny_dev')
  }
  return raw
}
