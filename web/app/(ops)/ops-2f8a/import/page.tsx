import { XlsxImport } from '@/components/ops/xlsx-import'

export const metadata = { title: 'ops · import', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

/** 表格批量导入模型价格。门禁在 ops-2f8a/layout.tsx,写库前 action 里还会再查一次 */
export default function OpsImport() {
  return (
    <div className="mx-auto max-w-6xl px-5 py-10">
      <h1 className="text-xl font-semibold">表格导入</h1>
      <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
        上传价格表(.xlsx),表头为「模型 | 输入 | 输出 | 缓存读取 | 缓存写入」,单位 ¥ / 百万 tokens。
        不收费的格子写「—」或留空。先出预览,确认后才写入;写入是一次性的,要么全成功要么全不改。
        只导入第一段文本模型,生图 / 生视频暂不支持。
      </p>
      <div className="mt-8"><XlsxImport /></div>
    </div>
  )
}
