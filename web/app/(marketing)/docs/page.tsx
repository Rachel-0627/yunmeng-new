import Link from 'next/link'
export default function Docs(){return <section className="mx-auto max-w-4xl px-5 py-14 space-y-4"><h1 className="text-2xl font-semibold">接入说明</h1><p>当前网关未开放真实调用，暂不提供可用于生产的 API 地址或充值方式。</p><p className="text-muted">价格确认、真实上游路由、计费与请求预算预占通过后再发布正式接入文档。</p><Link className="underline" href="/pricing">查看已公开价格预览</Link></section>}
