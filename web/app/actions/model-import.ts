'use server'
import type { ImportCandidate } from '@/lib/pricing/import-upstream'
import { hasOpsAccess } from '@/lib/auth/ops'
export type ImportState = { ok: boolean; message: string } | undefined
export async function listImportable(): Promise<{ candidates: ImportCandidate[]; error?: string }> {
  return { candidates: [], error: (await hasOpsAccess()) ? '旧上游导入已停用，等待 Excel 导入' : '未授权' }
}
export async function addModelFromUpstream(_prev: ImportState, _formData: FormData): Promise<ImportState> {
  return { ok: false, message: (await hasOpsAccess()) ? '旧上游导入已停用，等待 Excel 导入' : '未授权' }
}
