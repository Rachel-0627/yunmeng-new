'use server'
/** 3A 快速连接 ChatGPT：仅管理员；API Key 只进加密存储，不写日志、不回传浏览器。 */
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { hasOpsAccess } from '@/lib/auth/ops'
import { setSecret } from '@/lib/secrets/store'
import { featureReady } from '@/lib/env'
import { testOpenAIConnection, quickConnectOpenAI, type CandidateModel, type QuickResult } from '@/lib/gateway/quick-connect'
export type TestState = { ok: boolean; message: string; origin?: string; candidates?: CandidateModel[] } | undefined
export type ConnectState = { ok: boolean; message: string; results?: QuickResult[] } | undefined
async function requireAdmin() {
  const [user, ok] = await Promise.all([getCurrentUser(), hasOpsAccess()])
  if (!user || !ok) throw new Error('需要管理员权限')
  return user.id
}
const errorText = (e: unknown) => e instanceof Error ? e.message.slice(0, 240) : '操作失败'
export async function testConnection(_prev: TestState, form: FormData): Promise<TestState> {
  try { await requireAdmin() } catch { return { ok: false, message: '未授权' } }
  const origin = String(form.get('origin') ?? ''), apiKey = String(form.get('apiKey') ?? '')
  try {
    const r = await testOpenAIConnection({ origin, apiKey })
    const priced = r.candidates.filter(c => c.priced).length
    return { ok: true, origin: r.origin, candidates: r.candidates, message: `连接成功（${r.latencyMs}ms），上游共 ${r.total} 个模型，其中对话模型 ${r.candidates.length} 个，已有人民币售价 ${priced} 个。` }
  } catch (e) { return { ok: false, message: '连接失败：' + errorText(e) } }
}
const rate = z.string().trim().regex(/^\d{1,12}(\.\d{1,6})?$/)
export async function connectChatGPT(_prev: ConnectState, form: FormData): Promise<ConnectState> {
  let actorId: string
  try { actorId = await requireAdmin() } catch { return { ok: false, message: '未授权' } }
  if (!featureReady.secrets()) return { ok: false, message: '请先在服务器环境变量配置 SECRETS_KEK（openssl rand -base64 32），API Key 才能加密保存' }
  const selected = form.getAll('model').map(String)
  const models = []
  for (const id of selected) {
    const v = (k: string) => String(form.get(k + ':' + id) ?? '').trim()
    const input = rate.safeParse(v('input')), output = rate.safeParse(v('output'))
    if (!input.success || !output.success) return { ok: false, message: id + '：请填写输入/输出成本（元/百万 token）' }
    const opt = (k: string) => { const raw = v(k); if (raw === '') return null; const p = rate.safeParse(raw); if (!p.success) throw new Error(id + '：缓存成本格式无效'); return p.data }
    try { models.push({ upstreamModel: id, costs: { input: input.data, output: output.data, cacheRead: opt('cacheRead'), cacheWrite: opt('cacheWrite') } }) } catch (e) { return { ok: false, message: errorText(e) } }
  }
  if (!models.length) return { ok: false, message: '请至少勾选一个已定价的模型' }
  try {
    const r = await quickConnectOpenAI({
      origin: String(form.get('origin') ?? ''), apiKey: String(form.get('apiKey') ?? '') || null,
      groupId: String(form.get('groupId') ?? 'gpt'), groupName: String(form.get('groupName') ?? 'GPT'),
      evidence: String(form.get('evidence') ?? ''), goLive: form.get('goLive') === 'on', models, actorId,
      saveSecret: (slot, value) => setSecret(slot, value, actorId),
    })
    revalidatePath('/ops-2f8a/routes'); revalidatePath('/ops-2f8a/connect')
    const ok = r.results.filter(x => x.ok).length
    return { ok: ok > 0, results: r.results, message: `完成：${ok}/${r.results.length} 个模型成功，产品分组「${r.groupId}」，Key 已加密保存为 ${r.credentialRef}` }
  } catch (e) { return { ok: false, message: errorText(e) } }
}
