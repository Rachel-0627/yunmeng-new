/** 佣金按北京时间自然月累计，次月 8 日结算。中国没有夏令时，固定 +8 小时。 */
const OFFSET = 8 * 3600_000
export const PAY_DAY = 8
export const monthOf = (d: Date) => new Date(d.getTime() + OFFSET).toISOString().slice(0, 7)
export function shiftMonth(period: string, n: number) {
  const [y, m] = period.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7)
}
/** 这个月的佣金在哪一天结算（北京时间当天 0 点）。 */
export const payDate = (period: string) => new Date(Date.parse(shiftMonth(period, 1) + '-0' + PAY_DAY + 'T00:00:00Z') - OFFSET)
/** 到 now 为止，最近一个已到结算日的月份。 */
export function duePeriod(now: Date) {
  const last = shiftMonth(monthOf(now), -1)
  return now.getTime() >= payDate(last).getTime() ? last : shiftMonth(last, -1)
}
/** 某笔所属月份的佣金最早在哪天发：结算日已过还没发的，等下一个结算日。 */
export function nextPayDate(period: string, now: Date) {
  let p = period
  while (payDate(p).getTime() <= now.getTime()) p = shiftMonth(p, 1)
  return payDate(p)
}
export const monthText = (period: string) => { const [y, m] = period.split('-'); return y + ' 年 ' + Number(m) + ' 月' }
export const shortMonth = (period: string) => Number(period.slice(5)) + ' 月'
export const dateText = (d: Date) => d.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })
