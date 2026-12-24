import { SupportEmail } from '@/components/support-email'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'
export const dynamic='force-dynamic'
export default function Status(){return <section className="mx-auto max-w-4xl px-5 py-14 space-y-4"><h1 className="text-2xl font-semibold">服务状态</h1><p>{publicGatewayEnabled()?'API 服务运行中。':'API 暂未开放。'}</p><p className="text-muted">此页不触发任何上游检测；如遇调用异常请联系客服：<SupportEmail /></p></section>}
