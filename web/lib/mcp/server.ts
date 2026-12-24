/**
 * 云梦生图、生视频的 MCP 工具（Streamable HTTP，无会话）。用户在 Codex 里说一句话就能生成。
 *
 * 防误扣与防重复扣费：
 *   1. 报价用只读的 quote_*；生成工具带上的 confirmed_cost 必须与当前价格一致才会扣费，不带也只报价。
 *   2. 生成工具标为「非只读」，Codex 默认会在调用前弹窗让用户确认；报价和查询是只读的，不弹窗。
 *   3. 同一密钥、同样的参数 10 分钟内只提交一次，重复调用返回原任务；确实要再来一份需传 new_copy。
 *   4. 结果未知（上游待核对）的任务一直占位，不会因为重试再扣一次。
 * 计费、余额、结算全部复用 images.ts / videos.ts，这里不碰账本。
 * 生图任务与去重记录在进程内存里：只适用于单实例；重启后丢的是链接，不影响账目。
 */
import { createHash, randomUUID } from 'node:crypto'
import { extractKey } from '../keys'
import { logger } from '../logger'
import { site } from '../site'
import { apiOrigin } from '../connect/origin'
import { readBody } from '../gateway/gateway'
import { RequestFault } from '../gateway/nonstream-request'
import { authUnitRequest, handleImages, parseImageRequest, pickVariant } from '../gateway/images'
import { createVideo, retrieveVideo, pickVideoVariant } from '../gateway/videos'
import { heldSeconds, secondsRangeError } from '../gateway/video-request'
import { parseSeedanceRequest, refLimitError } from '../gateway/video-seedance'
import { liveUnitModel, listUnitPrices, unitAmount } from '../billing/unit'
import { effectiveTier, tierUnitPrices, type Tier } from '../pricing/tiers'
import { DEFAULT_IMAGE, DEFAULT_VIDEO } from './defaults'
import { signVideoLink } from './video-link'
import { previewImages, type PreviewContent } from './preview'
import { RESULT_VIEW_META, listResultView, readResultView } from './result-view'
import { shortImageUrl } from '../gateway/image-file'

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26']
const DEDUPE_MS = 10 * 60 * 1000, KEEP_MS = 24 * 60 * 60 * 1000, MAX_TASKS = 5000
/** 单次工具调用最多等多久：低于 Codex 文档写的默认 60 秒超时。 */
const waitMs = () => Number(process.env.YUNMENG_MCP_WAIT_MS ?? 45_000)
const pollMs = () => Math.min(5000, Math.max(20, waitMs() / 5))

type State = { status: 'running' | 'done' | 'failed' | 'review'; text: string; urls?: string[] }
type Task = { id: string; owner: string; print: string; at: number; label: string; state: State; work: Promise<void> }
const store = globalThis as unknown as { __yunmengMcpTasks?: Map<string, Task> }
const tasks = (store.__yunmengMcpTasks ??= new Map<string, Task>())
function prune() {
  const now = Date.now()
  for (const [id, t] of tasks) if (now - t.at > KEEP_MS || (tasks.size > MAX_TASKS && t.state.status !== 'running')) tasks.delete(id)
}

type Args = Record<string, unknown>
type Result = { content: ({ type: 'text'; text: string } | PreviewContent)[]; isError?: boolean }
const say = (text: string, isError = false, images: PreviewContent[] = []): Result => ({ content: [{ type: 'text', text }, ...images], ...(isError ? { isError } : {}) })
const yuan = (micro: number) => (micro / 1_000_000).toFixed(6).replace(/0{1,4}$/, '')
const str = (d: string, extra: Args = {}) => ({ type: 'string', description: d, ...extra })
const COST = str('用户已同意的费用（元），原样填报价里的数字，如 "0.06"。用户没同意时不要调用。')
const COPY = { type: 'boolean', description: '用户明确要用同样的描述再生成一份（会再扣一次费）时才填 true。' }

const IMAGE_PROPS = { prompt: str('画面描述'), model: str('模型，默认 ' + DEFAULT_IMAGE), n: { type: 'integer', minimum: 1, maximum: 10, description: '张数，默认 1' }, size: str('分辨率 1K、2K、4K，或 1024x1024 这样的宽x高；默认 1K，越大越贵，各模型支持的档位见 list_models') }
const VIDEO_PROPS = { prompt: str('画面和镜头描述'), model: str('模型，默认 ' + DEFAULT_VIDEO), duration: { type: 'integer', minimum: 1, maximum: 60, description: '秒数，默认 5；各模型范围不同' }, resolution: str('清晰度，默认取该模型最低档', { enum: ['480p', '720p', '1080p', '4k'] }), ratio: str('画幅，默认 16:9', { enum: ['16:9', '9:16', '4:3', '3:4', '1:1', '21:9'] }), image_url: str('可选：参考图片的公网 https 地址') }
const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
const SPEND = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
const schema = (properties: Args, required: string[] = []) => ({ type: 'object', additionalProperties: false, required, properties })
const PAY = '费用从用户的云梦余额扣。先用报价工具拿到价格并告诉用户，用户同意后，用同样的参数加上 confirmed_cost 调用。'

export const TOOLS = [
  { name: 'list_models', title: '查看模型和价格', description: '列出云梦可用的生图、生视频模型和人民币价格。不扣费。', inputSchema: schema({}), annotations: READ },
  { name: 'quote_image', title: '图片报价', description: '查询生成图片要多少钱。不生成，不扣费。', inputSchema: schema(IMAGE_PROPS, ['prompt']), annotations: READ },
  { name: 'generate_image', title: '生成图片（扣费）', description: '用云梦生成图片。' + PAY, inputSchema: schema({ ...IMAGE_PROPS, confirmed_cost: COST, new_copy: COPY }, ['prompt', 'confirmed_cost']), annotations: SPEND, _meta: RESULT_VIEW_META },
  { name: 'quote_video', title: '视频报价', description: '查询生成视频要多少钱。不生成，不扣费。', inputSchema: schema(VIDEO_PROPS, ['prompt']), annotations: READ },
  { name: 'generate_video', title: '生成视频（扣费）', description: '用云梦生成视频，通常要几分钟。' + PAY, inputSchema: schema({ ...VIDEO_PROPS, confirmed_cost: COST, new_copy: COPY }, ['prompt', 'confirmed_cost']), annotations: SPEND, _meta: RESULT_VIEW_META },
  { name: 'get_task', title: '查询生成结果', description: '查询图片或视频任务，最多等约 45 秒。还在生成就继续用同一个 task_id 查，不要重新生成。不扣费。', inputSchema: schema({ task_id: str('任务号') }, ['task_id']), annotations: READ, _meta: RESULT_VIEW_META },
]
const INSTRUCTIONS = '云梦的生图、生视频工具。规则：1. 生成要花用户的钱，先用 quote_image 或 quote_video 报价，用户同意后才带 confirmed_cost 生成。2. 任务还在生成时用 get_task 继续查，不要重新提交。3. 提示「待核对」时停下来告诉用户，不要重试。4. 完成后，图片和视频会在工具结果的小窗里直接显示。回复里把链接写成 [查看原图](链接) 或 [播放视频](链接) 这样的短文字，不要贴出整串网址，并说明 24 小时内有效。5. 用户说看不到图片或视频，或要求保存时，才把文件下载到当前工作目录，再用 ![图片](完整路径) 或 ![视频](完整路径) 展示；Windows 路径写成 C:/目录/文件名 的形式，用正斜杠，不加尖括号。6. 不要向用户索要密钥。'

const hash = (s: string) => createHash('sha256').update(s).digest('hex')
/** 内部调用沿用用户请求的密钥与来源地址。 */
function inner(req: Request, path: string, body?: unknown) {
  const headers = new Headers(req.headers)
  for (const h of ['content-length', 'transfer-encoding', 'accept-encoding', 'connection']) headers.delete(h)
  headers.set('content-type', 'application/json')
  return new Request('http://internal' + path, { method: body ? 'POST' : 'GET', headers, ...(body ? { body: JSON.stringify(body) } : {}) })
}
async function errorText(res: Response) {
  try { return String(((await res.json()) as { error?: { message?: unknown } }).error?.message ?? '').slice(0, 500) || '状态 ' + res.status } catch { return '状态 ' + res.status }
}
/** 失败的响应分两类：确定没扣费（可改了再试），或结果未知（保留占位，禁止重试）。 */
async function failure(res: Response): Promise<State> {
  const message = await errorText(res)
  if (res.status === 503 && message.includes('待核对')) return { status: 'review', text: '结果待核对，费用暂时扣着，核对后会结算或退回。请不要重新生成，可以联系云梦客服 ' + site.supportEmail + '。' }
  return { status: 'failed', text: '没有生成，没有扣费：' + message }
}

function submit(owner: string, print: string, label: string, id: string, run: () => Promise<State>) {
  const t: Task = { id, owner, print, at: Date.now(), label, state: { status: 'running', text: '' }, work: Promise.resolve() }
  tasks.set(id, t) // 先占位再提交，并发的相同请求不会重复扣费
  t.work = run().then(s => { t.state = s }, e => {
    logger.error('MCP 任务异常', { id, detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown' })
    t.state = { status: 'review', text: '结果未知，可能已经扣费。请不要重新生成，先到云梦「用量」页核对。' }
  })
  return t
}
/** 找到仍有效的相同请求。已失败（没扣费）的不算。 */
function duplicate(owner: string, print: string) {
  for (const t of tasks.values()) if (t.owner === owner && t.print === print && t.state.status !== 'failed' && (t.state.status !== 'done' || Date.now() - t.at < DEDUPE_MS)) return t
  return null
}
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
async function settle(t: Task) {
  await Promise.race([t.work, sleep(waitMs())])
  const s = t.state
  if (s.status === 'running') return say('「' + t.label + '」还在生成。任务号：' + t.id + '。请用 get_task 继续查询，不要重新生成。')
  if (s.status === 'done') return say(s.text, false, await previewImages(s.urls ?? []))
  return say(s.text, true)
}

/** 报价或核对用户同意的金额；返回 null 表示可以提交。 */
function gate(micro: number, args: Args, label: string): Result | null {
  const price = yuan(micro), c = args.confirmed_cost
  if (c === undefined || c === null || c === '') return say('报价：' + label + '，费用 ¥' + price + '。还没有提交，也没有扣费。请把费用告诉用户，用户同意后，用同样的参数加上 confirmed_cost: "' + price + '" 调用生成工具。')
  if (typeof c !== 'string' && typeof c !== 'number') throw new RequestFault('confirmed_cost 无效')
  const n = Number(String(c).replace(/^¥/, ''))
  if (!Number.isFinite(n) || Math.round(n * 1_000_000) !== micro) return say('费用对不上：当前价格是 ¥' + price + '，用户同意的是 ' + String(c).slice(0, 20) + '。没有提交，也没有扣费。请重新向用户确认。', true)
  return null
}

async function generateImage(req: Request, owner: string, tier: Tier, a: Args, quoteOnly = false) {
  const body: Args = { model: a.model ?? DEFAULT_IMAGE, prompt: a.prompt, n: a.n ?? 1, ...(a.size === undefined ? {} : { size: a.size }) }
  const p = parseImageRequest(body), m = await liveUnitModel(p.model, 'image')
  if (!m) throw new RequestFault('模型 ' + p.model.slice(0, 80) + ' 不存在或未开放，可用 list_models 查看')
  const variant = pickVariant(m.prices, p.payload), label = p.model + '，' + (variant === '标准' ? '' : variant + '，') + p.n + ' 张图'
  const print = hash(JSON.stringify(['image', body]))
  const same = quoteOnly || a.new_copy === true ? null : duplicate(owner, print)
  if (same) return settle(same)
  const stop = gate(unitAmount(tierUnitPrices(m.prices, m.costs ?? null, tier)[variant], p.n), a, label)
  if (stop) return stop
  const again = a.new_copy === true ? null : duplicate(owner, print) // 查价期间可能已有相同请求提交
  if (again) return settle(again)
  return settle(submit(owner, print, label, 'image_' + randomUUID().replace(/-/g, ''), async () => {
    const res = await handleImages(inner(req, '/v1/images/generations', body))
    if (!res.ok) return failure(res)
    const data = ((await res.json()) as { data: { url?: unknown }[] }).data
    const urls = await Promise.all(data.map(d => d.url).filter((u): u is string => typeof u === 'string').map(shortImageUrl))
    if (!data.length) return { status: 'failed', text: '没有生成出图片，费用已全额退回。' }
    if (!urls.length) return { status: 'review', text: '图片已生成并扣费，但上游没有返回下载链接。请不要重新生成，联系云梦客服处理：' + site.supportEmail }
    return { status: 'done', text: '图片已生成（' + label + '）。链接 24 小时内有效：\n' + urls.map((u, i) => '[查看原图' + (urls.length > 1 ? ' ' + (i + 1) : '') + '](' + u + ')').join('\n'), urls }
  }))
}

async function generateVideo(req: Request, owner: string, tier: Tier, a: Args, quoteOnly = false) {
  const model = a.model ?? DEFAULT_VIDEO
  if (typeof model !== 'string') throw new RequestFault('model 无效')
  const m = await liveUnitModel(model, 'video')
  if (!m || m.upstream?.apiFormat !== 'seedance') throw new RequestFault('视频模型 ' + model.slice(0, 80) + ' 不存在或未开放，可用 list_models 查看')
  const lowest = ['480p', '720p', '1080p', '2160p'].find(r => m.prices[r] !== undefined) ?? '720p'
  if (a.image_url !== undefined && typeof a.image_url !== 'string') throw new RequestFault('image_url 无效')
  const body: Args = { model, prompt: a.prompt, duration: a.duration ?? 5, resolution: a.resolution ?? (lowest === '2160p' ? '4k' : lowest), ratio: a.ratio ?? '16:9' }
  if (a.image_url) {
    if (typeof a.prompt !== 'string' || !a.prompt.trim()) throw new RequestFault('缺少 prompt')
    body.content = [{ type: 'text', text: a.prompt }, { type: 'image_url', role: 'reference_image', image_url: { url: a.image_url } }]
    delete body.prompt
  }
  const p = parseSeedanceRequest(body), variant = pickVideoVariant(m.prices, p)
  const bad = (m.unit === 'second' ? secondsRangeError(p.seconds, m.upstream.minSeconds, m.upstream.maxSeconds)?.replace('seconds', 'duration') : null) ?? refLimitError(p.refCounts, m.upstream.refLimits)
  if (bad) throw new RequestFault(bad)
  const label = model + '，' + p.seconds + ' 秒 ' + String(body.resolution) + ' 视频'
  const print = hash(JSON.stringify(['video', body]))
  const same = quoteOnly || a.new_copy === true ? null : duplicate(owner, print)
  if (same) return follow(req, same)
  const stop = gate(unitAmount(tierUnitPrices(m.prices, m.costs ?? null, tier)[variant], m.unit === 'second' ? heldSeconds(p.seconds, variant) : 1), a, label)
  if (stop) return stop
  const again = a.new_copy === true ? null : duplicate(owner, print)
  if (again) return follow(req, again)
  const t = submit(owner, print, label, 'submit_' + randomUUID().replace(/-/g, ''), async () => {
    const res = await createVideo(inner(req, '/v1/videos', body))
    if (!res.ok) return failure(res)
    return { status: 'done', text: ((await res.json()) as { id: string }).id }
  })
  return follow(req, t)
}
/** 视频提交成功后 state.text 是本站任务号；状态以数据库和上游为准，重启后仍可用任务号查询。 */
async function follow(req: Request, t: Task) {
  await Promise.race([t.work, sleep(waitMs())])
  if (t.state.status !== 'done') return settle(t)
  const r = await videoStatus(req, t.state.text, false)
  if (r.failed) t.state = { status: 'failed', text: r.text }
  return say(r.text, r.failed)
}

async function videoStatus(req: Request, id: string, wait: boolean): Promise<{ text: string; failed: boolean }> {
  const until = Date.now() + waitMs()
  for (;;) {
    const res = await retrieveVideo(inner(req, '/v1/videos/' + id), id)
    if (!res.ok && res.status !== 503) return { text: '查不到这个任务：' + await errorText(res), failed: true }
    const v = res.ok ? await res.json() as { status: string; error?: { message?: string } | null } : { status: 'unknown' as string, error: null }
    if (v.status === 'completed') return { text: '视频已生成。链接 24 小时内有效，浏览器打开就能播放（末尾加 ?download=1 是下载）：\n[播放视频](' + apiOrigin() + '/v1/videos/file/' + signVideoLink(id) + ')', failed: false }
    if (v.status === 'failed') return { text: '视频生成失败，费用已全额退回。' + (v.error?.message ?? ''), failed: true }
    if (!wait || Date.now() + pollMs() >= until) return { text: '视频已提交，还在生成，通常要几分钟。任务号：' + id + '。请用 get_task 继续查询，不要重新生成。', failed: false }
    await sleep(pollMs())
  }
}

async function getTask(req: Request, owner: string, a: Args) {
  const id = a.task_id
  if (typeof id !== 'string' || id.length > 80) throw new RequestFault('task_id 无效')
  if (/^video_[0-9a-f]{32}$/.test(id)) { const r = await videoStatus(req, id, true); return say(r.text, r.failed) }
  const t = tasks.get(id)
  if (!t || t.owner !== owner) return say('找不到这个任务。请不要直接重新生成，先让用户到云梦「用量」页核对有没有扣费。', true)
  return id.startsWith('submit_') ? follow(req, t) : settle(t)
}

async function listModels(tier: Tier) {
  const rows = await listUnitPrices(tier)
  const line = (r: (typeof rows)[number]) => '- ' + r.modelId + '：' + Object.entries(r.prices).map(([k, v]) => (k === '标准' ? '' : k + ' ') + '¥' + v.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') + '/' + (r.unit === 'image' ? '张' : r.unit === 'second' ? '秒' : '条')).join('，') + (r.minSeconds || r.maxSeconds ? '（' + (r.minSeconds ?? 1) + '–' + (r.maxSeconds ?? 60) + ' 秒）' : '')
  return say('图片：\n' + rows.filter(r => r.kind === 'image').map(line).join('\n') + '\n视频（「有参考」指带参考视频）：\n' + rows.filter(r => r.kind === 'video' && r.apiFormat === 'seedance').map(line).join('\n'))
}

async function callTool(req: Request, owner: string, tier: Tier, params: Args) {
  const a = (params.arguments ?? {}) as Args
  if (!a || typeof a !== 'object' || Array.isArray(a)) return say('参数必须是对象', true)
  const tool = TOOLS.find(t => t.name === params.name)
  if (!tool) return null
  const extra = Object.keys(a).find(k => !(k in tool.inputSchema.properties))
  if (extra) return say('不支持的参数：' + extra.slice(0, 40), true)
  try {
    if (tool.name === 'list_models') return await listModels(tier)
    if (tool.name === 'quote_image') return await generateImage(req, owner, tier, a, true)
    if (tool.name === 'quote_video') return await generateVideo(req, owner, tier, a, true)
    if (tool.name === 'generate_image') return await generateImage(req, owner, tier, a)
    if (tool.name === 'generate_video') return await generateVideo(req, owner, tier, a)
    return await getTask(req, owner, a)
  } catch (e) {
    if (e instanceof RequestFault) return say(e.message + '（没有扣费）', true)
    logger.error('MCP 工具失败', { tool: tool.name, detail: e instanceof Error ? e.message.slice(0, 200) : 'unknown' })
    return say('服务暂时不可用。如果刚才已经提交过，请先用 get_task 或「用量」页核对，不要直接重试。', true)
  }
}

export async function handleMcp(req: Request): Promise<Response> {
  const auth = await authUnitRequest(req); if (auth instanceof Response) return auth
  prune()
  const reply = (id: unknown, body: Args, status = 200) => Response.json({ jsonrpc: '2.0', id: id ?? null, ...body }, { status, headers: { 'Cache-Control': 'no-store' } })
  let msg: Args
  try {
    const v = (await readBody(req.body, 256 * 1024)).value
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new RequestFault('只接受单个 JSON-RPC 消息')
    msg = v as Args
  } catch (e) { return reply(null, { error: { code: -32700, message: e instanceof RequestFault ? e.message : '请求无效' } }, 400) }
  if (msg.id === undefined || msg.id === null) return new Response(null, { status: 202 }) // 通知不需要回复
  const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Args
  if (msg.method === 'initialize') {
    const want = String(params.protocolVersion ?? '')
    return reply(msg.id, { result: { protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0], capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'yunmeng', title: '云梦生图生视频', version: '0.1.0' }, instructions: INSTRUCTIONS } })
  }
  if (msg.method === 'ping') return reply(msg.id, { result: {} })
  if (msg.method === 'tools/list') return reply(msg.id, { result: { tools: TOOLS } })
  if (msg.method === 'resources/list') return reply(msg.id, { result: listResultView() })
  if (msg.method === 'resources/templates/list') return reply(msg.id, { result: { resourceTemplates: [] } })
  if (msg.method === 'resources/read') {
    const view = readResultView(params.uri)
    return view ? reply(msg.id, { result: view }) : reply(msg.id, { error: { code: -32002, message: '没有这个资源' } })
  }
  if (msg.method === 'tools/call') {
    const owner = hash(extractKey(req.headers) ?? '')
    const result = await callTool(req, owner, effectiveTier(auth.user), params)
    return result ? reply(msg.id, { result }) : reply(msg.id, { error: { code: -32602, message: '没有这个工具' } })
  }
  return reply(msg.id, { error: { code: -32601, message: '不支持的方法' } })
}
