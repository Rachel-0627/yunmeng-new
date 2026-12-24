import Link from 'next/link'
import { SupportEmail } from '@/components/support-email'
import { publicGatewayEnabled } from '@/lib/gateway/gateway'
export const dynamic='force-dynamic'
export default function Docs(){
 if(!publicGatewayEnabled())return <section className="mx-auto max-w-4xl px-5 py-14 space-y-4"><h1 className="text-2xl font-semibold">接入说明</h1><p>API 暂未开放。</p><Link className="underline" href="/pricing">查看价格</Link></section>
 const base=(process.env.APP_URL??'').replace(/\/$/,'')
 return <section className="mx-auto max-w-4xl px-5 py-14 space-y-4 [overflow-wrap:anywhere]"><h1 className="text-2xl font-semibold">接入说明</h1>
  <p>接口地址：<code className="font-mono">{base}/v1</code>，兼容 OpenAI 格式（/v1/chat/completions、/v1/responses、/v1/images/generations）和 Anthropic 格式（/v1/messages）。</p>
  <p>登录后在「API 密钥」页创建密钥并选择分组，可一键导入 CC Switch 或 Cherry Studio。余额用卡密充值。</p>
  <h2 className="pt-4 text-lg font-semibold">Claude Code</h2>
  <p>用 Claude 分组的密钥，一键导入 CC Switch 或设置环境变量 ANTHROPIC_BASE_URL=<code className="font-mono">{base}</code>、ANTHROPIC_AUTH_TOKEN=你的密钥，然后在终端运行 <code className="font-mono">claude</code>。</p>
  <p className="rounded-md border border-amber-500/60 bg-amber-500/10 p-3 text-sm">注意：Claude 桌面 App 里的 Claude Code 不走中转站（它会用 App 自己的登录），请在终端使用命令行版 Claude Code。</p>
  <h2 id="codex-media" className="pt-4 text-lg font-semibold">在 Codex 里生成图片和视频</h2>
  <p>设置一次，以后在 Codex 里说一句话就能生成。任何分组的密钥都可以用，费用从云梦余额扣。</p>
  <ol className="list-decimal space-y-2 pl-6">
   <li>安装 CC Switch 和 Codex。</li>
   <li>在「API 密钥」页新建一把密钥，点「一键导入 Codex 生图、生视频」，在 CC Switch 的确认框里点「导入」。供应商列表不会变，在 CC Switch 的「MCP」页面能看到「yunmeng」就是成功了。</li>
   <li>完全退出 Codex，再重新打开，新建一个任务。</li>
   <li>说出想要的画面，例如「用云梦画一只在窗台晒太阳的橘猫」，或「用云梦做一段 4 秒的海浪视频」。</li>
   <li>Codex 会先告诉你价格。你同意后，如果它询问是否允许使用云梦工具，点允许。</li>
   <li>图片完成后会附带预览图，同时给出原图链接。视频通常要几分钟，完成后给出播放链接，浏览器打开就能看；想在对话里直接播放，就说「把视频保存到电脑，并在对话里播放」。链接 24 小时内有效，请及时保存。</li>
  </ol>
  <p>不用 CC Switch：创建密钥后，页面下方的「手动配置」里有「Codex 生图、生视频」一段，复制到 Codex 的设置文件末尾，再重新打开 Codex。</p>
  <ul className="list-disc space-y-2 pl-6">
   <li>更换模型不用设置，直接在 Codex 里说，例如「列出云梦的生图模型和价格」，再说「用云梦的某个模型画……」。</li>
   <li>密钥保存在你电脑的 Codex 设置里。请不要把密钥发到对话里。</li>
   <li>同样的要求 10 分钟内重复提交只扣一次。想再要一份，请直接说「再生成一份」。</li>
   <li>明确失败会全额退回。提示「待核对」时请不要重新生成，费用会在核对后结算或退回。</li>
   <li>换了密钥：先在 CC Switch 的 MCP 列表里删除「yunmeng」，再重新导入。</li>
   <li>只适用于 Codex，普通的 ChatGPT 网页聊天用不了。</li>
  </ul>
  <h2 className="pt-4 text-lg font-semibold">需要帮助</h2>
  <p>遇到问题请发邮件到 <SupportEmail />，写明账号、出错时间和报错内容。请不要在邮件里发送密钥或密码。</p>
  <Link className="underline" href="/pricing">查看在售模型与价格</Link></section>
}
