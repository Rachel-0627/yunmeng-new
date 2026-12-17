import Link from 'next/link'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'
export const dynamic='force-dynamic'
export default function Docs(){
 if(!publicGatewayEnabled())return <section className="mx-auto max-w-4xl px-5 py-14 space-y-4"><h1 className="text-2xl font-semibold">接入说明</h1><p>API 暂未开放。</p><Link className="underline" href="/pricing">查看价格</Link></section>
 const base=(process.env.APP_URL??'').replace(/\/$/,'')
 return <section className="mx-auto max-w-4xl px-5 py-14 space-y-4"><h1 className="text-2xl font-semibold">接入说明</h1>
  <p>接口地址：<code className="font-mono">{base}/v1</code>，兼容 OpenAI 格式（/v1/chat/completions、/v1/responses、/v1/images/generations）和 Anthropic 格式（/v1/messages）。</p>
  <p>登录后在「API 密钥」页创建密钥并选择分组，可一键导入 CC Switch 或 Cherry Studio。余额用卡密充值。</p>
  <h2 className="pt-4 text-lg font-semibold">Claude Code</h2>
  <p>用 Claude 分组的密钥，一键导入 CC Switch 或设置环境变量 ANTHROPIC_BASE_URL=<code className="font-mono">{base}</code>、ANTHROPIC_AUTH_TOKEN=你的密钥，然后在终端运行 <code className="font-mono">claude</code>。</p>
  <p className="rounded-md border border-amber-500/60 bg-amber-500/10 p-3 text-sm">注意：Claude 桌面 App 里的 Claude Code 不走中转站（它会用 App 自己的登录），请在终端使用命令行版 Claude Code。</p>
  <Link className="underline" href="/pricing">查看在售模型与价格</Link></section>
}
