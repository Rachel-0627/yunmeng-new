/**
 * 3B 公开网关请求解析：Chat Completions、Anthropic Messages、OpenAI Responses。
 *
 * 与 2C 基础解析器的区别：支持工具调用、图片、思考、流式等真实客户端（Claude Code、Codex、Cursor、Cherry Studio）
 * 会用到的参数；但仍是白名单 —— 任何会产生 Token 之外费用（联网搜索、代码执行、优先级服务等级）
 * 或让输入量脱离请求体（previous_response_id、服务端会话）的参数都拒绝，保证预算上界可推导。
 */
import { RequestFault, object } from './nonstream-request'
import { MAX_IMAGES } from './large-body'
import type { RouteProtocol } from './route-types'

export type EndpointKind = 'chat' | 'messages' | 'responses'
export const KIND_PROTOCOL: Record<EndpointKind, RouteProtocol> = { chat: 'openai', messages: 'anthropic', responses: 'openai' }
export const KIND_PATH: Record<EndpointKind, string> = { chat: '/v1/chat/completions', messages: '/v1/messages', responses: '/v1/responses' }
export const LIVE_MAX_OUTPUT = 128_000
/** 客户端未指定输出上限时注入的默认值（Codex/Cherry Studio 常不传）。 */
export const DEFAULT_OUTPUT = 32_000
/**
 * 预扣时输出 Token 的下限。部分思考型模型（如 deepseek-v4-pro、kimi-k2.7-code）的思考 Token
 * 不受客户端 max_tokens 约束，max_tokens 设得很小时实际输出会超过预扣、请求转人工对账且不扣费。
 * 预扣按 max(客户端上限, 本下限) 计；转发给上游的 max_tokens 不变，只影响在途冻结额度。
 */
export const RESERVE_OUTPUT_FLOOR = 8192
/** 单张图片的保守 Token 上界（OpenAI 高清图约 1.1k–2.5k，Claude 约 1.6k）。 */
const IMAGE_TOKENS = 3000

function fail(message: string): never { throw new RequestFault(message) }
const MODEL = /^[a-zA-Z0-9一-鿿][a-zA-Z0-9一-鿿._:/-]{0,127}$/

const ALLOWED: Record<EndpointKind, string[]> = {
  chat: ['model', 'messages', 'max_tokens', 'max_completion_tokens', 'stream', 'stream_options', 'temperature', 'top_p', 'tools', 'tool_choice', 'parallel_tool_calls', 'response_format', 'stop', 'seed', 'presence_penalty', 'frequency_penalty', 'user', 'reasoning_effort', 'n', 'logit_bias', 'logprobs', 'top_logprobs', 'metadata', 'store', 'verbosity', 'prompt_cache_key', 'safety_identifier', 'service_tier'],
  messages: ['model', 'messages', 'system', 'max_tokens', 'stream', 'temperature', 'top_p', 'top_k', 'tools', 'tool_choice', 'stop_sequences', 'metadata', 'thinking', 'service_tier', 'output_config'],
  responses: ['model', 'input', 'instructions', 'max_output_tokens', 'stream', 'tools', 'tool_choice', 'parallel_tool_calls', 'reasoning', 'text', 'temperature', 'top_p', 'store', 'include', 'prompt_cache_key', 'metadata', 'truncation', 'user', 'safety_identifier', 'service_tier', 'top_logprobs'],
}
/**
 * 会让输入量脱离请求体（服务端会话、存储的提示词、后台任务）或引入按次计费的参数：明确拒绝。
 * 其余不认识的参数（客户端新版本常加，如 Claude Code 的 context_management、Codex 的 client_metadata）
 * 安全丢弃、不转发上游，避免整个请求失败；丢弃只会少用功能，不会多花钱。
 */
const REJECTED = ['previous_response_id', 'conversation', 'background', 'prompt', 'container', 'mcp_servers']
/** 只放行纯客户端工具（模型输出调用参数，由客户端执行）；托管工具按次收费或会读取外部数据，拒绝。 */
const CLIENT_TOOL_TYPES: Record<EndpointKind, (string | undefined)[]> = {
  chat: ['function', 'custom'],
  messages: [undefined, 'custom', 'bash_20241022', 'bash_20250124', 'text_editor_20241022', 'text_editor_20250124', 'text_editor_20250429', 'text_editor_20250728', 'computer_20241022', 'computer_20250124'],
  responses: ['function', 'custom', 'local_shell', 'apply_patch'],
}

/** 统计请求体里的图片数量（各协议写法不同，统一按键名识别）。 */
function countImages(value: unknown, depth = 0): number {
  if (depth > 64) fail('请求结构嵌套过深')
  if (Array.isArray(value)) return value.reduce((n: number, v) => n + countImages(v, depth + 1), 0)
  if (!value || typeof value !== 'object') return 0
  const o = value as Record<string, unknown>
  const self = o.type === 'image_url' || o.type === 'image' || o.type === 'input_image' ? 1 : 0
  if (o.type === 'input_file' || o.type === 'file' || o.type === 'document') fail('暂不支持文件/文档输入')
  return self + Object.values(o).reduce((n: number, v) => n + countImages(v, depth + 1), 0)
}
function stripCacheControl(value: unknown, depth = 0): unknown {
  if (depth > 64) fail('请求结构嵌套过深')
  if (Array.isArray(value)) return value.map(v => stripCacheControl(v, depth + 1))
  if (!value || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) if (k !== 'cache_control') out[k] = stripCacheControl(v, depth + 1)
  return out
}
function outputLimit(v: unknown, name: string): number | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1 || v > LIVE_MAX_OUTPUT) fail(name + ' 须为 1–' + LIVE_MAX_OUTPUT + ' 的整数')
  return v
}
function checkTools(tools: unknown, kind: EndpointKind, nested = false) {
  if (tools === undefined) return
  if (!Array.isArray(tools) || tools.length > 512) fail('tools 须为最多 512 项的数组')
  for (const t of tools) {
    const type = object(t).type
    // Codex 把一组自己执行的工具装在 namespace 里（没拿到模型目录时尤其如此）：里面每个都是客户端工具才放行
    if (kind === 'responses' && type === 'namespace' && !nested) { if (object(t).tools === undefined) fail('工具组缺少 tools'); checkTools(object(t).tools, kind, true); continue }
    if (type !== undefined && typeof type !== 'string') fail('工具类型无效')
    if (!CLIENT_TOOL_TYPES[kind].includes(type as string | undefined)) fail('暂不支持托管工具：' + String(type).slice(0, 40) + '（联网搜索、代码执行等按次计费的工具未开放）')
  }
}

export type ParsedLive = {
  kind: EndpointKind; model: string; stream: boolean; maxOutput: number
  /** 预扣用的输出上界：max(maxOutput, RESERVE_OUTPUT_FLOOR)，不超过 LIVE_MAX_OUTPUT。 */
  reserveOutput: number
  /** 输入 Token 的保守上界：按字节数（每个 Token 至少对应 1 字节文本）加消息与图片开销。 */
  inputBound: number
  payload: Record<string, unknown>
  /** 未识别、已丢弃的参数名（只记日志，便于发现客户端新参数） */
  dropped: string[]
}

export function parseLive(value: unknown, kind: EndpointKind, bytes: number, opts: { cacheWrite: boolean } = { cacheWrite: true }): ParsedLive {
  const b = object(value)
  const rejected = Object.keys(b).filter(k => REJECTED.includes(k))
  if (rejected.length) fail('暂不支持的参数：' + rejected.slice(0, 5).join(', '))
  const dropped = Object.keys(b).filter(k => !ALLOWED[kind].includes(k))
  if (typeof b.model !== 'string' || !MODEL.test(b.model)) fail('模型 ID 无效')
  if (b.stream !== undefined && typeof b.stream !== 'boolean') fail('stream 须为布尔值')
  const stream = b.stream === true
  if (b.service_tier !== undefined && !['auto', 'default', 'standard_only'].includes(String(b.service_tier))) fail('不支持指定优先级服务等级')
  checkTools(b.tools, kind)
  const payload: Record<string, unknown> = { ...b }
  for (const k of dropped) delete payload[k]
  let maxOutput: number, messages = 0
  if (kind === 'chat') {
    if (b.n !== undefined && b.n !== 1) fail('n 只能为 1')
    if (!Array.isArray(b.messages) || b.messages.length < 1 || b.messages.length > 5000) fail('messages 数量须为 1–5000')
    for (const m of b.messages) { const r = object(m).role; if (!['system', 'developer', 'user', 'assistant', 'tool', 'function'].includes(String(r))) fail('消息角色无效') }
    messages = b.messages.length
    if (b.max_tokens !== undefined && b.max_completion_tokens !== undefined) fail('只能指定一种输出上限')
    const given = outputLimit(b.max_completion_tokens, 'max_completion_tokens') ?? outputLimit(b.max_tokens, 'max_tokens')
    maxOutput = given ?? DEFAULT_OUTPUT
    if (given === undefined) payload.max_completion_tokens = maxOutput
    if (b.stream_options !== undefined) { const o = object(b.stream_options); if (Object.keys(o).some(k => k !== 'include_usage' && k !== 'include_obfuscation')) fail('不支持的流式选项') }
    if (stream) payload.stream_options = { ...(b.stream_options as object | undefined), include_usage: true }
    else delete payload.stream_options
  } else if (kind === 'messages') {
    if (!Array.isArray(b.messages) || b.messages.length < 1 || b.messages.length > 5000) fail('messages 数量须为 1–5000')
    // Claude Code 会在对话中途插入 role=system 的消息（配合 mid-conversation-system beta）
    for (const m of b.messages) { const r = object(m).role; if (r !== 'user' && r !== 'assistant' && r !== 'system') fail('消息角色无效') }
    messages = b.messages.length
    const given = outputLimit(b.max_tokens, 'max_tokens')
    if (given === undefined) fail('必须填写 max_tokens')
    maxOutput = given
    if (b.thinking !== undefined) { const t = object(b.thinking); if (t.type === 'enabled' && (typeof t.budget_tokens !== 'number' || t.budget_tokens >= maxOutput)) fail('thinking.budget_tokens 须小于 max_tokens') }
    if (!opts.cacheWrite) { payload.messages = stripCacheControl(b.messages); if (b.system !== undefined) payload.system = stripCacheControl(b.system); if (b.tools !== undefined) payload.tools = stripCacheControl(b.tools) }
  } else {
    if (b.input === undefined || (typeof b.input !== 'string' && !Array.isArray(b.input))) fail('input 须为字符串或数组')
    if (Array.isArray(b.input) && b.input.length > 20000) fail('input 项过多')
    messages = Array.isArray(b.input) ? b.input.length : 1
    const given = outputLimit(b.max_output_tokens, 'max_output_tokens')
    maxOutput = given ?? DEFAULT_OUTPUT
    if (given === undefined) payload.max_output_tokens = maxOutput
    if (b.truncation !== undefined && b.truncation !== 'disabled' && b.truncation !== 'auto') fail('truncation 无效')
  }
  const images = countImages(kind === 'chat' || kind === 'messages' ? b.messages : b.input)
  if (images > MAX_IMAGES) fail('图片数量过多（最多 ' + MAX_IMAGES + ' 张）')
  const inputBound = bytes + 16 * messages + images * IMAGE_TOKENS + 8192
  const reserveOutput = Math.min(LIVE_MAX_OUTPUT, Math.max(maxOutput, RESERVE_OUTPUT_FLOOR))
  return { kind, model: b.model, stream, maxOutput, reserveOutput, inputBound, payload, dropped }
}
