import Link from 'next/link'
import { connection } from 'next/server'
import { CodeBlock } from '@/components/marketing/code-block'
import { site } from '@/lib/site'

/** 首页接入示例里展示的地址:与新建密钥后给用户的地址一致(YUNMENG_API_ORIGIN,否则 APP_URL) */
function apiOrigin() {
  return (process.env.YUNMENG_API_ORIGIN || process.env.APP_URL || site.apiBaseUrl).replace(/\/+$/, '')
}

const CLIENTS = ['Claude Code', 'Codex', 'Cherry Studio']

const STATS = [
  { n: '1 个', t: '环境变量完成接入' },
  { n: '4 类', t: '独立费率：输入、输出、缓存读写' },
  { n: '¥', t: '人民币预付，按量扣费' },
]

const FEATURES = [
  { title: '原生接口，照常工作', body: 'Anthropic Messages 与 OpenAI 兼容接口，流式输出、工具调用、提示缓存保持原样。' },
  { title: '人民币计价，按量扣费', body: '每个模型独立配置输入、输出与缓存读写四类费率，预付余额，没有订阅。' },
  { title: '每一笔都对得上', body: '消费按价格版本记入账本，控制台里随时查看用量、流水与余额。' },
]

/** 浅网格背景:用边框色画线,向四周渐隐;深色模式自动跟随 --border */
const gridBg: React.CSSProperties = {
  backgroundImage:
    'linear-gradient(var(--border) 1px, transparent 1px), linear-gradient(90deg, var(--border) 1px, transparent 1px)',
  backgroundSize: '48px 48px',
  maskImage: 'radial-gradient(ellipse 80% 70% at 60% 30%, #000 30%, transparent 85%)',
  WebkitMaskImage: 'radial-gradient(ellipse 80% 70% at 60% 30%, #000 30%, transparent 85%)',
  opacity: 0.7,
}

export default async function Home() {
  await connection() // 运行时读取环境变量里的接口地址,不在构建时写死
  const origin = apiOrigin()
  const snippet = `export ANTHROPIC_BASE_URL=${origin}\nexport ANTHROPIC_AUTH_TOKEN=sk-你的密钥\n\nclaude`

  return (
    <>
      <section className="relative overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute inset-0" style={gridBg} />
        <div
          aria-hidden
          className="pointer-events-none absolute top-24 left-[55%] h-80 w-[520px] rounded-full bg-[var(--accent)] opacity-[0.12] blur-3xl"
        />

        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-6 pt-20 pb-24 sm:pt-24 lg:grid-cols-[1.05fr_1fr] lg:gap-14">
          <div className="min-w-0">
            <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3.5 py-1.5 font-mono text-[13px] text-[var(--accent)]">
              <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--accent)]" />
              <span>适用于 {CLIENTS.join(' · ')}</span>
            </span>
            <h1 className="mt-7 text-[30px] font-semibold leading-[1.2] tracking-tight sm:text-5xl sm:leading-[1.15] lg:text-[54px]">
              把编程助手接到云梦，
              <br />
              <span className="text-[var(--accent)]">其他什么都不用改。</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-[var(--muted)]">
              只需改一个环境变量。原生 Anthropic Messages 接口、流式输出、工具调用和提示缓存都和原来一样工作。人民币计价，预付余额，按量扣费，没有订阅。
            </p>
            <div className="mt-10 flex flex-wrap gap-3">
              <Link
                href="/register"
                className="rounded-lg bg-[var(--accent)] px-6 py-3 text-base font-medium text-white transition-opacity hover:opacity-90"
              >
                开始使用 →
              </Link>
              <Link
                href="/pricing"
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-6 py-3 text-base font-medium transition-colors hover:bg-[var(--card)]"
              >
                查看模型价格
              </Link>
            </div>
          </div>

          <div className="min-w-0 shadow-[0_20px_50px_-20px_rgba(15,17,21,.18)]">
            <CodeBlock label="~/project — zsh" code={snippet} terminal />
          </div>
        </div>
      </section>

      <section className="border-t border-[var(--border)] bg-[var(--card)]">
        <div className="mx-auto max-w-6xl px-6 py-16">
          <div className="grid divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--bg)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            {STATS.map((s) => (
              <div key={s.t} className="px-7 py-6">
                <div className="font-mono text-3xl font-semibold text-[var(--accent)]">{s.n}</div>
                <div className="mt-2 text-[15px] text-[var(--muted)]">{s.t}</div>
              </div>
            ))}
          </div>

          <div className="mt-6 grid gap-5 sm:grid-cols-3">
            {FEATURES.map((f) => (
              <article key={f.title} className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-6">
                <h2 className="text-lg font-semibold">{f.title}</h2>
                <p className="mt-2.5 text-[15px] leading-7 text-[var(--muted)]">{f.body}</p>
              </article>
            ))}
          </div>

          <div className="mt-6 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-6 py-4 text-[15px] leading-7 text-[var(--muted)]">
            {site.disclosure}{' '}
            <Link href="/docs" className="whitespace-nowrap underline underline-offset-4 hover:text-[var(--fg)]">
              了解接入说明
            </Link>
          </div>
        </div>
      </section>
    </>
  )
}
