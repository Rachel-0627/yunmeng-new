import Link from 'next/link'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'
export const dynamic='force-dynamic'
export default function Docs(){
 if(!publicGatewayEnabled())return <section className="mx-auto max-w-4xl px-5 py-14 space-y-4"><h1 className="text-2xl font-semibold">接入说明</h1><p>API 暂未开放。</p><Link className="underline" href="/pricing">查看价格</Link></section>
 const base=(process.env.APP_URL??'').replace(/\/$/,'')
 return <section className="mx-auto max-w-4xl px-5 py-14 space-y-4"><h1 className="text-2xl font-semibold">接入说明</h1>
  <p>接口地址：<code className="font-mono">{base}/v1</code>，兼容 OpenAI 格式（/v1/chat/completions、/v1/responses、/v1/images/generations）和 Anthropic 格式（/v1/messages）。</p>
  <p>登录后在「API 密钥」页创建密钥并选择分组，可一键导入 CC Switch 或 Cherry Studio。余额用卡密充值。</p>
  <Link className="underline" href="/pricing">查看在售模型与价格</Link></section>
}
