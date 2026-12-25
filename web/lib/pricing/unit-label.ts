/** 按张 / 按秒计费模型的公开展示类型与单位名（纯函数，前后端都能用）。 */
export type PublicUnitPrice = { modelId: string; displayName: string; kind: string; unit: string; prices: Record<string, string> }
const UNIT_LABEL: Record<string, string> = { image: '张', second: '秒', request: '次', kchar: '千字符' }
export const unitLabel = (u: string) => UNIT_LABEL[u] ?? u
const KIND_LABEL: Record<string, string> = { image: '生图', video: '视频', audio: '音频' }
export const kindLabel = (k: string) => KIND_LABEL[k] ?? '其他'
/** 规格的展示名；音频的「有参考」专指带参考视频。 */
export const variantLabel = (kind: string, variant: string) => kind === 'audio' && variant === '有参考' ? '带参考视频' : variant
/** 价格页分类按钮名：按数量计价的模型单独一类 */
export const UNIT_CATEGORY = '生图、视频与音频'
