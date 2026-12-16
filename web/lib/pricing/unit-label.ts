/** 按张 / 按秒计费模型的公开展示类型与单位名（纯函数，前后端都能用）。 */
export type PublicUnitPrice = { modelId: string; displayName: string; kind: string; unit: string; prices: Record<string, string> }
const UNIT_LABEL: Record<string, string> = { image: '张', second: '秒', request: '次' }
export const unitLabel = (u: string) => UNIT_LABEL[u] ?? u
/** 价格页分类按钮名：生图与视频单独一类 */
export const UNIT_CATEGORY = '生图与视频'
