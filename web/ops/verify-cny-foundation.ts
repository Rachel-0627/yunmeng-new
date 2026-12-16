import assert from 'node:assert/strict'
import { cnyToMicro, microToCny, fenToMicro, microToFen, formatCny } from '../lib/money'
import { requireCnyDevDatabaseUrl } from '../lib/db/dev-url'
assert.equal(cnyToMicro('1.000001'), 1000001)
assert.equal(cnyToMicro('0.29'), 290000)
assert.equal(cnyToMicro('-0.000001'), -1)
assert.equal(microToCny(1000001), 1.000001)
assert.equal(fenToMicro(29), 290000)
assert.equal(microToFen(290000), 29)
assert.equal(formatCny(1), '¥0.000001')
assert.equal(formatCny(-1230000), '−¥1.23')
assert.throws(() => cnyToMicro('0.0000001'))
assert.throws(() => cnyToMicro('NaN'))
assert.throws(() => cnyToMicro('999999999999999'))
assert.throws(() => microToFen(1))
assert.throws(() => fenToMicro(0.1))
assert.equal(requireCnyDevDatabaseUrl('postgres://u:p@127.0.0.1:55439/yunmeng_cny_dev'), 'postgres://u:p@127.0.0.1:55439/yunmeng_cny_dev')
for (const url of [undefined, 'postgres://u:p@prod.example:5432/yunmeng_cny_dev', 'postgres://u:p@localhost:5432/router', 'postgres://u:p@localhost/yunmeng_cny_dev', 'postgres://u:p@localhost:5432/yunmeng_cny_dev?host=prod.example']) assert.throws(() => requireCnyDevDatabaseUrl(url))
console.log('1A: 金额转换、精度、数据库隔离测试通过')
