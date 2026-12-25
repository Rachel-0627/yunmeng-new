import { redirect } from 'next/navigation'
/** 旧地址：会员升级已并入个人中心。 */
export default function Partner() { redirect('/dashboard/account') }
