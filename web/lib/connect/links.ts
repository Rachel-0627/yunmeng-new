/**
 * 3B 用户一键连接：根据新建的密钥生成各客户端的导入链接与配置文本。
 * 纯函数，浏览器与服务端都可用；密钥只出现在返回给本人的链接里，不发给任何第三方服务。
 *
 * 协议依据：
 *   CC Switch  ccswitch://v1/import?resource=provider&app=claude|codex&...（官方深链接文档 v1）
 *              ccswitch://v1/import?resource=mcp&apps=codex&config=base64(JSON{mcpServers})（生图、生视频、生音频工具）
 *   Cherry Studio  cherrystudio://providers/api-keys?v=1&data=base64(JSON{id,baseUrl,apiKey,name,type})
 */
export type ConnectProtocol = 'openai' | 'anthropic'
/** model：用户在下拉框里选的模型；不在可用列表里时忽略。不传则用默认（Claude 不写死，Codex 用 preferredCodexModel）。 */
export type ConnectInput = { origin: string; siteName: string; apiKey: string; protocol: ConnectProtocol; models: string[]; model?: string; /** 分组里 GPT 的单次输入上限 */ maxInput?: number }
/** title：这个导入是干什么用的；after：导入后去哪里看（各软件里的位置不同，容易以为没导入成功）。
 *  warning：醒目提示（如该分组模型不适用于这个客户端），面板用醒目样式显示 */
export type ImportLink = { id: string; label: string; title: string; hint: string; after: string; url: string; warning?: string }
export type Snippet = { id: string; title: string; hint: string; text: string }

const b64 = (text: string) => {
  const bytes = new TextEncoder().encode(text)
  let bin = ''; for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

/** CC Switch 用量卡片脚本：读取本站 /v1/usage 显示人民币余额（只请求同源 HTTPS）。 */
export const CC_SWITCH_USAGE_SCRIPT = `({
  request: {
    url: "{{baseUrl}}".replace(/\\/+$/, "").replace(/\\/v1$/, "") + "/v1/usage",
    method: "GET",
    headers: { "Authorization": "Bearer {{apiKey}}" }
  },
  extractor: function (r) {
    if (r.isValid === false) return { isValid: false, invalidMessage: r.status || "查询失败" };
    return { isValid: true, planName: r.planName, remaining: r.remaining, unit: r.unit || "CNY" };
  }
})`

const NATIVE_CLAUDE = /^claude-(sonnet|opus|haiku|fable)-/
/** 生图、视频、音频等按次模型不是对话模型，不参与 Claude Code 的模型映射。 */
const NON_CHAT = /image|video|audio|tts|seedance|banana/i
/** 下拉框可选的对话模型（排除生图、视频、音频）。 */
export const chatModels = (models: string[]) => models.filter(m => !NON_CHAT.test(m))
type ClaudeTiers = { model?: string; sonnetModel?: string; opusModel?: string; haikuModel?: string; fableModel?: string }
function claudeTiers(all: string[]): ClaudeTiers {
  const models = chatModels(all)
  // 全部是原版 Claude 模型名时不写模型，Claude Code 用自带列表；否则显式映射四档。
  if (!models.length || models.every(m => NATIVE_CLAUDE.test(m))) return {}
  // 主模型和 haiku 档优先用 sonnet（便宜），opus/fable 取列表里最新的一个，避免默认落到最贵的模型。
  const latest = (re: RegExp) => models.filter(m => re.test(m)).sort().at(-1)
  const main = latest(/sonnet/i) ?? models[0]
  return { model: main, sonnetModel: main, opusModel: latest(/opus/i) ?? main, haikuModel: latest(/haiku/i) ?? main, fableModel: latest(/fable/i) ?? latest(/opus/i) ?? main }
}
/** Codex 默认模型：优先 codex 专用模型，其次 gpt-5 系列，再其次第一个。 */
export function preferredCodexModel(models: string[]) {
  return models.find(m => /codex/i.test(m)) ?? models.find(m => /^gpt-5/i.test(m)) ?? models[0] ?? ''
}

/**
 * 这组模型能不能给 Codex 用：Codex 走 Responses 接口并带内置工具，目前只有 GPT 系（gpt-* / o1、o3… / *codex*）可用。
 * 按模型名判断而不按分组 id，新开的非 GPT 分组（如 Gemini）自动带上提示，GPT 分组不受影响。
 */
export const isCodexModel = (model: string) => !NON_CHAT.test(model) && /^(gpt-|o\d)|codex/i.test(model)
export function codexCompatible(models: string[]) {
  return !chatModels(models).length || models.some(isCodexModel)
}
export const CODEX_UNSUPPORTED_WARNING = '这个分组的模型暂不支持 Codex，导入后 Codex 会无法使用；请用下方的 Cherry Studio 或 OpenAI SDK。'

/**
 * Codex 的 config.toml。暂不带 model_catalog_url（只列所选模型的菜单）：有用户重新导入后菜单全空，Codex 取不到目录时不会退回自带列表。
 * web_search 关闭：本站不支持托管的联网搜索；Codex 拿不到模型目录时会带上它，请求会被拒绝。
 * model_context_window：Codex 到它的 90% 时自动压缩。Codex 自带信息里 gpt-6.2-sol 是 50 万，不写的话要到 45 万才压缩；
 * 上游超过 27.2 万后输入约翻倍计价，所以最多写 27.2 万（约 24.5 万时压缩）；分组里有上限更低的 GPT 时按最低的写，因为这个设置对菜单里所有模型都生效。
 * CC Switch 4.0.10 起导入链接会保留这些设置，更旧的版本只取地址、密钥和模型，照常可用。
 */
const CODEX_WINDOW = 272_000
function codexToml(o: { id: string; name: string; v1: string; model: string; envKey?: string; maxInput?: number }) {
  const q = (v: string) => JSON.stringify(v)
  return [
    `model_provider = ${q(o.id)}`, `model = ${q(o.model)}`, ...(o.envKey ? [] : ['model_reasoning_effort = "high"']), 'web_search = "disabled"', ...(/^gpt-/.test(o.model) ? ['model_context_window = ' + Math.min(CODEX_WINDOW, o.maxInput ?? CODEX_WINDOW)] : []), '',
    `[model_providers.${o.id}]`, `name = ${q(o.name)}`, `base_url = ${q(o.v1)}`, 'wire_api = "responses"',
    o.envKey ? `env_key = ${q(o.envKey)}` : 'requires_openai_auth = true',
  ].join('\n')
}

export function normalizeOrigin(origin: string) {
  const u = new URL(origin)
  if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') throw new Error('接口地址必须是 HTTPS')
  return u.origin
}

export function buildConnect(input: ConnectInput): { links: ImportLink[]; snippets: Snippet[]; baseUrl: string; openaiBaseUrl: string } {
  const origin = normalizeOrigin(input.origin)
  const v1 = origin + '/v1'
  const name = input.siteName
  const links: ImportLink[] = []
  const snippets: Snippet[] = []
  const ccswitch = (params: Record<string, string | undefined>) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, v)
    return 'ccswitch://v1/import?' + q.toString()
  }
  const common = { resource: 'provider', name, homepage: origin, apiKey: input.apiKey, notes: name + ' · 人民币计价', usageScript: b64(CC_SWITCH_USAGE_SCRIPT), usageEnabled: 'true', usageAutoInterval: '30',
    // enabled=true：确认导入后直接设为当前供应商（CC Switch 深链参数，src-tauri/src/deeplink/provider.rs，v3.x 起支持）
    enabled: 'true' }
  const cherry = (type: string) => 'cherrystudio://providers/api-keys?v=1&data=' + encodeURIComponent(b64(JSON.stringify({ id: 'yunmeng', name, baseUrl: origin, apiKey: input.apiKey, type })))

  if (input.protocol === 'anthropic') {
    const chosen = input.model && chatModels(input.models).includes(input.model) ? input.model : undefined
    const tiers: ClaudeTiers = chosen ? { ...claudeTiers(input.models), model: chosen } : claudeTiers(input.models)
    links.push({ id: 'ccswitch-claude', label: '一键导入 Claude Code', title: '用云梦和 Claude Code 对话、写代码', after: 'CC Switch 的 Claude 供应商列表会多一条「' + name + '」。', hint: '需先安装 CC Switch；在弹出的确认框里点「导入」后会自动启用。只对终端里的命令行版 Claude Code 生效，Claude 桌面 App 里的 Claude Code 不走中转站（会用 App 自己的登录）。', url: ccswitch({ ...common, app: 'claude', endpoint: origin, apiFormat: 'anthropic', ...tiers }) })
    links.push({ id: 'cherry', label: '一键导入 Cherry Studio', title: '在 Cherry Studio 里聊天', after: 'Cherry Studio 的模型服务里会多一条「' + name + '」。', hint: '需先安装 Cherry Studio；导入后在它的设置里勾选要用的模型。', url: cherry('anthropic') })
    const env = [['ANTHROPIC_BASE_URL', origin], ['ANTHROPIC_AUTH_TOKEN', input.apiKey], ...('model' in tiers && tiers.model ? [['ANTHROPIC_MODEL', tiers.model]] : [])] as const
    snippets.push({ id: 'claude-env', title: 'Claude Code · macOS / Linux 终端', hint: '粘贴到终端后运行 claude；想长期生效请追加到 ~/.zshrc 或 ~/.bashrc', text: env.map(([k, v]) => `export ${k}="${v}"`).join('\n') })
    snippets.push({ id: 'claude-ps', title: 'Claude Code · Windows PowerShell', hint: '运行后重新打开终端生效', text: env.map(([k, v]) => `setx ${k} "${v}"`).join('\n') })
    snippets.push({ id: 'claude-settings', title: 'Claude Code · ~/.claude/settings.json', hint: '不想改环境变量时，把这段合并进设置文件', text: JSON.stringify({ env: Object.fromEntries(env) }, null, 2) })
  } else {
    const model = input.model && chatModels(input.models).includes(input.model) ? input.model : preferredCodexModel(chatModels(input.models))
    links.push({ id: 'ccswitch-codex', label: '一键导入 Codex 对话', title: '用云梦和 Codex 对话、写代码', after: 'CC Switch 的 Codex 供应商列表会多一条「' + name + '」。', hint: '需先安装 CC Switch；在弹出的确认框里点「导入」后会自动启用。然后完全退出 Codex 再打开，新建任务。Codex 菜单里会列出它自带的全部模型，选了本站没有的会提示可用模型。', url: ccswitch({ ...common, app: 'codex', endpoint: v1, apiFormat: 'openai_responses', model, configFormat: 'json', config: b64(JSON.stringify({ config: codexToml({ id: 'custom', name, v1, model, maxInput: input.maxInput }) })) }), ...(codexCompatible(input.models) ? {} : { warning: CODEX_UNSUPPORTED_WARNING }) })
    links.push({ id: 'cherry', label: '一键导入 Cherry Studio', title: '像 ChatGPT 一样聊天（Cherry Studio）', after: 'Cherry Studio 的模型服务里会多一条「' + name + '」。', hint: '需先安装 Cherry Studio；导入后在它的设置里勾选要用的模型。', url: cherry('openai') })
    snippets.push({ id: 'chat-client', title: 'ChatGPT 式聊天客户端（ChatBox、NextChat、LobeChat 等）', hint: '在客户端设置里选择「OpenAI API 兼容」，填入下面两项；如果客户端要求地址带 /v1，用第二行', text: `API 地址：${origin}\nAPI 地址（带 /v1）：${v1}\nAPI 密钥：${input.apiKey}\n可用模型：${input.models.join('、') || '（见控制台模型列表）'}` })
    snippets.push({ id: 'codex-toml', title: 'Codex · ~/.codex/config.toml', hint: '保存后在终端执行下一段设置密钥，再运行 codex', text: codexToml({ id: 'yunmeng', name, v1, model, envKey: 'YUNMENG_API_KEY', maxInput: input.maxInput }) })
    snippets.push({ id: 'codex-env', title: 'Codex · 设置密钥（macOS / Linux）', hint: 'Windows PowerShell 把 export 换成 setx，并去掉等号两边的空格', text: `export YUNMENG_API_KEY="${input.apiKey}"` })
    snippets.push({ id: 'openai-sdk', title: 'OpenAI SDK（Python）', hint: '程序里调用时这样写', text: `from openai import OpenAI\nclient = OpenAI(base_url="${v1}", api_key="${input.apiKey}")\nprint(client.chat.completions.create(model="${model}", messages=[{"role": "user", "content": "你好"}]).choices[0].message.content)` })
  }
  return { links, snippets, baseUrl: origin, openaiBaseUrl: v1 }
}

/**
 * Codex 生图、生视频、生音频工具（MCP，见 lib/mcp/server.ts）的导入链接与手动配置。任何分组的密钥都能用，与 Codex 用哪家模型对话无关。
 * CC Switch 遇到同名工具会保留旧配置、不更新密钥，所以换密钥时要先删掉旧的，界面上必须提示。
 */
export function buildMediaConnect(input: { origin: string; apiKey: string }): { link: ImportLink; snippet: Snippet } {
  const url = normalizeOrigin(input.origin) + '/mcp', auth = 'Bearer ' + input.apiKey
  const config = b64(JSON.stringify({ mcpServers: { yunmeng: { type: 'http', url, headers: { Authorization: auth } } } }))
  return {
    link: { id: 'ccswitch-codex-media', label: '一键导入 Codex 生图、生视频、生音频', title: '在 Codex 里生成图片、视频和音频', after: '供应商列表不会变。请到 CC Switch 的「MCP」页面，能看到「yunmeng」就是成功了。', hint: '需先安装 CC Switch；在弹出的确认框里点「导入」，然后完全退出 Codex 再打开，直接说「用云梦画一只橘猫」。会先报价，你同意后才扣费。', url: 'ccswitch://v1/import?' + new URLSearchParams({ resource: 'mcp', apps: 'codex', enabled: 'true', config }) },
    snippet: { id: 'codex-media-toml', title: 'Codex 生图、生视频、生音频 · ~/.codex/config.toml', hint: '不用 CC Switch 时，把这段加到文件末尾，保存后重新打开 Codex；文件里已有 [mcp_servers.yunmeng] 时直接替换那一段', text: `[mcp_servers.yunmeng]\nurl = ${JSON.stringify(url)}\nhttp_headers = { Authorization = ${JSON.stringify(auth)} }` },
  }
}
