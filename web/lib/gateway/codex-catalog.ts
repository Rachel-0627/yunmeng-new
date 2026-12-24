/**
 * Codex 模型目录：让 Codex 的模型菜单只列出用户导入时选的那一个模型（地址里的 ?model=）。
 *
 * Codex 0.161 起，供应商配置里写了 model_catalog_url 就只认这个地址返回的模型（不再混入内置列表）。
 * 返回的是 Codex 自己的格式，不是 /v1/models 的格式；模型信息（提示词、推理强度、工具方式）照抄官方快照
 * codex-models.json，请求内容与不设目录时一致。快照用 ops/update-codex-models.ts 更新。
 */
import * as zlib from 'node:zlib'
import { isCodexModel } from '../connect/links'
import snapshot from './codex-models.json'

type Row = Record<string, unknown> & { slug: string; priority: number }
const official = new Map((snapshot.models as unknown as Row[]).map(m => [m.slug, m]))

/** a < b（只比较 x.y.z；认不出版本号时当作新版）。 */
function olderThan(a: string | null, b: unknown) {
  const parse = (v: unknown) => typeof v === 'string' ? /^(\d+)\.(\d+)\.(\d+)/.exec(v)?.slice(1).map(Number) : undefined
  const x = parse(a), y = parse(b)
  if (!x || !y) return false
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]
  return false
}

/** 官方快照里没有的模型，或客户端版本太旧、用不了官方信息时：只用最基本的能力，字段取自 Codex 对未知模型的默认值。 */
function genericRow(slug: string, name: string): Row {
  return {
    slug, display_name: name, description: null, priority: 90, visibility: 'list', supported_in_api: true,
    default_reasoning_level: 'medium', supported_reasoning_levels: [{ effort: 'low', description: 'Low' }, { effort: 'medium', description: 'Medium' }, { effort: 'high', description: 'High' }],
    shell_type: 'unified_exec', support_verbosity: false, default_verbosity: null, apply_patch_tool_type: null,
    truncation_policy: { mode: 'bytes', limit: 10_000 }, context_window: 272_000, max_context_window: 272_000,
    experimental_supported_tools: [], availability_nux: null, upgrade: null,
    model_messages: { instructions_template: snapshot.prompt },
  }
}

/**
 * only：菜单只列这一个；没给，或它已下架、密钥分组里没有时，列出全部可用的，避免菜单变空。
 * 其余可用的模型也返回，但标成 hide（菜单里不显示）：接着问旧会话时 Codex 沿用会话自己的模型，
 * 目录里查不到它就会改用通用设置，带上网关不支持的工具，请求会被拒绝。
 */
export function codexCatalog(models: { id: string; name: string }[], clientVersion: string | null, only?: string | null): { models: Row[] } {
  const usable = models.filter(m => isCodexModel(m.id))
  const picked = usable.some(m => m.id === only)
  const rows = usable.map(m => ({ ...describe(m), ...(picked && m.id !== only ? { visibility: 'hide' } : {}) }))
  return { models: rows.sort((a, b) => a.priority - b.priority) }

  function describe(m: { id: string; name: string }): Row {
    const row = official.get(m.id)
    if (!row || olderThan(clientVersion, row.minimal_client_version)) return genericRow(m.id, row ? String(row.display_name) : m.name)
    // 升级提示会推荐云梦没有的模型；Fast 档（priority）网关不支持。都去掉，免得误导。
    return { ...row, upgrade: null, availability_nux: null, service_tiers: [], additional_speed_tiers: [], default_service_tier: null }
  }
}

// Node 22.15 起才有 zstd，类型包里也没有；没有时不压缩，不能让接口报错
const z = zlib as unknown as { zstdCompress?: (b: string, o: object, cb: (e: Error | null, r: Buffer) => void) => void; constants: Record<string, number> }
const compress = (json: string) => new Promise<Uint8Array<ArrayBuffer>>((ok, fail) => {
  if (!z.zstdCompress) return fail(new Error('当前 Node 不支持 zstd'))
  z.zstdCompress(json, { params: { [z.constants.ZSTD_c_compressionLevel]: 19, [z.constants.ZSTD_c_windowLog]: 20 } }, (e, r) => e ? fail(e) : ok(new Uint8Array(r)))
})
const packed = new Map<string, Promise<Uint8Array<ArrayBuffer>>>()

/**
 * 目录响应。Codex 等 5 秒就放弃，而且指定了目录地址时不会退回自带列表，菜单会变空，所以要尽量小、尽量快：
 * 各模型的提示词大段相同，用大窗口的 zstd 压缩能去掉重复（约 79KB 的 gzip 降到 30KB 以内），结果按内容缓存。
 * 客户端不认 zstd 时返回原文，由外层照常 gzip。
 */
export async function codexCatalogResponse(models: { id: string; name: string }[], clientVersion: string | null, only: string | null, acceptEncoding: string | null): Promise<Response> {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' }
  const json = JSON.stringify(codexCatalog(models, clientVersion, only))
  if (!/(^|,)\s*zstd\s*(,|$)/i.test(acceptEncoding ?? '')) return new Response(json, { headers })
  const cached = packed.get(json), body = cached ?? compress(json)
  if (!cached) {
    // 组合很少（模型 × 分组 × 新旧客户端）；设上限只是防止异常情况占内存
    if (packed.size >= 32) packed.clear()
    packed.set(json, body)
    body.catch(() => packed.delete(json))
  }
  try { return new Response(await body, { headers: { ...headers, 'Content-Encoding': 'zstd' } }) } catch { return new Response(json, { headers }) }
}
