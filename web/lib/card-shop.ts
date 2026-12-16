/** 卡密购买链接：环境变量 YUNMENG_CARD_SHOP_URL，只接受 https 地址；没配或格式不对就不显示按钮。 */
export function cardShopUrl(): string | null {
  const raw = process.env.YUNMENG_CARD_SHOP_URL?.trim()
  if (!raw) return null
  try { const u = new URL(raw); return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : null } catch { return null }
}
