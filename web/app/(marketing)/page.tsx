import Link from 'next/link'
import { connection } from 'next/server'
import { CodeBlock } from '@/components/marketing/code-block'
import { site } from '@/lib/site'

/** 首页接入示例里展示的地址:与新建密钥后给用户的地址一致(YUNMENG_API_ORIGIN,否则 APP_URL) */
function apiOrigin() {
  return (process.env.YUNMENG_API_ORIGIN || process.env.APP_URL || site.apiBaseUrl).replace(/\/+$/, '')
}

const CLIENTS = ['CLAUDE CODE', 'CODEX', 'CHERRY STUDIO']

const FEATURES = [
  { title: '原生接口，照常工作', body: 'Anthropic Messages 与 OpenAI 兼容接口，流式输出、工具调用、提示缓存保持原样。' },
  { title: '人民币计价，按量扣费', body: '每个模型独立配置输入、输出与缓存读写四类费率，预付余额，没有订阅。' },
  { title: '每一笔都对得上', body: '消费按价格版本记入账本，控制台里随时查看用量、流水与余额。' },
]

export default async function Home() {
  await connection() // 运行时读取环境变量里的接口地址,不在构建时写死
  const origin = apiOrigin()
  const snippet = `export ANTHROPIC_BASE_URL=${origin}\nexport ANTHROPIC_AUTH_TOKEN=sk-你的密钥\n\nclaude`

  return (
    <>
      <section className="mx-auto max-w-5xl px-6 pt-20 pb-16 sm:pt-28">
        <div className="max-w-3xl">
          <p className="font-mono text-sm tracking-wider text-[var(--accent)]">
            适用于 {CLIENTS.join(' · ')}
          </p>
          <h1 className="mt-6 text-4xl font-semibold leading-[1.15] tracking-tight sm:text-6xl sm:leading-[1.12]">
            把编程助手接到云梦，
            <br className="hidden sm:block" />
            <span className="text-[var(--accent)]">其他什么都不用改。</span>
          </h1>
          <p className="mt-7 max-w-2xl text-lg leading-8 text-[var(--muted)] sm:text-xl sm:leading-9">
            只需改一个环境变量。原生 Anthropic Messages 接口、流式输出、工具调用和提示缓存都和原来一样工作。
            人民币计价，预付余额，按量扣费，没有订阅。
          </p>

          <div className="mt-10">
            <CodeBlock label="Claude Code" code={snippet} />
          </div>

          <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--card)] px-6 py-4 text-[15px] leading-7 text-[var(--muted)]">
            {site.disclosure}{' '}
            <Link href="/docs" className="whitespace-nowrap underline underline-offset-4 hover:text-[var(--fg)]">
              了解接入说明
            </Link>
          </div>

          <div className="mt-9 flex flex-wrap gap-3">
            <Link
              href="/register"
              className="rounded-lg bg-[var(--fg)] px-6 py-3 text-base font-medium text-[var(--bg)] transition-opacity hover:opacity-85"
            >
              开始使用 →
            </Link>
            <Link
              href="/pricing"
              className="rounded-lg border border-[var(--border)] px-6 py-3 text-base font-medium transition-colors hover:bg-[var(--card)]"
            >
              查看模型价格
            </Link>
          </div>
        </div>
      </section>

      <section className="border-t border-[var(--border)] bg-[var(--card)]">
        <div className="mx-auto grid max-w-5xl gap-5 px-6 py-16 sm:grid-cols-3">
          {FEATURES.map((f) => (
            <article key={f.title} className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-6">
              <h2 className="text-lg font-semibold">{f.title}</h2>
              <p className="mt-2.5 text-[15px] leading-7 text-[var(--muted)]">{f.body}</p>
            </article>
          ))}
        </div>
      </section>
    </>
  )
}
