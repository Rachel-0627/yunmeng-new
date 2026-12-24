/**
 * 更新 Codex 官方模型信息快照 lib/gateway/codex-models.json（给 /v1/codex/models 用）。
 * 来源：openai/codex 仓库（Apache-2.0）某个正式版标签里的 models.json 与 prompt.md。
 * 运行：tsx ops/update-codex-models.ts 0.180.0
 * 云梦上架新的 GPT 模型后跑一次；没更新时新模型用通用信息，也能用，只是少了官方的推理强度选项等。
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const version = process.argv[2] ?? ''
if (!/^\d+\.\d+\.\d+$/.test(version)) { console.error('用法：tsx ops/update-codex-models.ts <Codex 版本号，如 0.180.0>'); process.exit(1) }
const base = `https://raw.githubusercontent.com/openai/codex/rust-v${version}/codex-rs/models-manager/`
const get = async (file: string) => { const r = await fetch(base + file); if (!r.ok) throw new Error(file + ' 下载失败：HTTP ' + r.status); return r.text() }

async function main() {
  const [list, prompt] = await Promise.all([get('models.json'), get('prompt.md')])
  const models = (JSON.parse(list) as { models: Record<string, unknown>[] }).models
    .filter(m => m.visibility === 'list' && m.supported_in_api === true)
    .map(m => { const row = { ...m }; delete row.available_in_plans; return row })
  if (!models.length || models.some(m => typeof m.slug !== 'string')) throw new Error('models.json 格式变了，请检查')
  const out = { source: `openai/codex rust-v${version} (Apache-2.0)`, prompt, models }
  writeFileSync(join(__dirname, '../lib/gateway/codex-models.json'), JSON.stringify(out, null, 1) + '\n')
  console.log(version, models.map(m => m.slug).join(', '))
}
main().catch(e => { console.error(e); process.exit(1) })
