import assert from 'node:assert/strict'
import { createXlsx,readXlsx } from '../lib/pricing/excel/xlsx'
import { HEADERS,validateSheet } from '../lib/pricing/excel/validate'
import { unzipSync,zipSync,strToU8,strFromU8 } from 'fflate'
const rows=[HEADERS,['Claude'],['claude-fixture','11','55','0',''],['gpt-fixture','1.47','7.33','0.07','1.83']]
const file=createXlsx(rows)
const parsed=validateSheet(readXlsx(file))
assert.equal(parsed.length,2)
assert.equal(parsed[0].prices.cacheRead,'0.000000')
assert.equal(parsed[0].prices.cacheWrite,null)
assert.equal(parsed[1].prices.output,'7.330000')
assert.throws(()=>validateSheet(readXlsx(createXlsx([...rows,rows[2]]))),/重复/)
assert.throws(()=>validateSheet(readXlsx(createXlsx([HEADERS,['bad','-1','1','','']]))),/价格/)
assert.throws(()=>validateSheet(readXlsx(createXlsx([HEADERS,['bad','','1','','']]))),/价格/)
assert.throws(()=>readXlsx(new Uint8Array(10)),/xlsx/)
const files=unzipSync(file)
const path='xl/worksheets/sheet1.xml'
files[path]=strToU8(strFromU8(files[path]).replace('<is><t>11</t></is>','<f>1+10</f><v>11</v>'))
assert.throws(()=>readXlsx(zipSync(files)),/公式/)
const numericFiles=unzipSync(file)
numericFiles[path]=strToU8(strFromU8(numericFiles[path]).replace('<c r="B3" t="inlineStr"><is><t>11</t></is></c>','<c r="B3"><v>11</v></c>'))
assert.equal(validateSheet(readXlsx(zipSync(numericFiles)))[0].prices.input,'11.000000')
const hiddenFiles=unzipSync(file)
hiddenFiles[path]=strToU8(strFromU8(hiddenFiles[path]).replace('<row r="3">','<row r="3" hidden="1">'))
assert.throws(()=>readXlsx(zipSync(hiddenFiles)),/隐藏/)
console.log('XLSX 解析、空值与零价、重复模型、非法价格及公式拦截通过')
