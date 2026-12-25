import { UNLOCK_INVITEES } from './commission'

/** 后台页面用的状态说明。 */
export const NO_COMMISSION: Record<string, [string, string]> = {
  failed: ['调用失败', '钱已自动退回好友'],
  gift: ['花的是赠送额度', '赠送的钱不算佣金'],
  no_rate: ['没有设佣金比例', '到「会员价格」导入这个规格的比例'],
  no_profit: ['没有利润', '扣掉进货价和手续费后不赚钱'],
  cheat: ['邀请作弊', '已判定作弊，不再产生佣金'],
  payer_tier: ['好友不是标准会员', '按会员价付费的消费不产生佣金'],
  inviter_channel: ['邀请人是企业合作', '企业合作不参加邀请返佣'],
  inviter_off: ['邀请人账号停用', '停用期间不产生佣金'],
}
export const HOLD_TEXT: Record<string, string> = {
  locked: `有效好友还不够 ${UNLOCK_INVITEES} 位，佣金先保留`,
  paused: '你暂停了发放，恢复后下个结算日发',
  inactive: '账号已停用',
  flagged: '邀请可疑，等你核对',
}
