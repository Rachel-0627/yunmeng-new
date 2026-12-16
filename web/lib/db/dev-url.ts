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

/**
 * 3C 部署：YUNMENG_DEPLOY_MODE=production 时使用 YUNMENG_DATABASE_URL（Docker 内的 PostgreSQL 等）。
 * 生产模式同时禁止模拟路由与出口测试钩子；未声明生产模式时仍只允许本机隔离开发库。
 */
export function resolveDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  if (env.YUNMENG_DEPLOY_MODE === 'production') {
    const raw = env.YUNMENG_DATABASE_URL
    if (!raw) throw new Error('生产模式请配置 YUNMENG_DATABASE_URL')
    const url = new URL(raw)
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.pathname.length < 2) throw new Error('YUNMENG_DATABASE_URL 不是有效的 PostgreSQL 地址')
    if (url.pathname === '/yunmeng_cny_dev') throw new Error('生产模式不能使用开发库 yunmeng_cny_dev')
    return raw
  }
  return requireCnyDevDatabaseUrl(env.YUNMENG_CNY_DEV_DATABASE_URL)
}
