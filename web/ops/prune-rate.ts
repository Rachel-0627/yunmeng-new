/** 清理一天前过期的限流窗口（不影响当前窗口）。 */
import { pruneRateBuckets } from '../lib/rate-limit'
pruneRateBuckets().then(r => { console.log('已清理 ' + r.length + ' 条'); process.exit(0) }).catch(e => { console.error(e); process.exit(1) })
