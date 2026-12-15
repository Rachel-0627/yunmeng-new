import assert from 'node:assert/strict'
import { createXlsx,readXlsx } from '../lib/pricing/excel/xlsx'
import { HEADERS,validateSheet,parseSheet } from '../lib/pricing/excel/validate'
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
// 对外价目表布局：标题、说明、分节、分类行，后接按张/秒计价分节（虚构数据，不含真实价格）。
const brochure=[['示例 · 模型价格表'],['所有价格单位为人民币 ¥'],[],['一、文本模型（¥ / 每百万 tokens）'],['模型','输入','输出','缓存读取','缓存写入'],['Anthropic Claude'],['claude-fixture','1','5','0.1','1.25'],['Google Gemini'],['gemini-fixture','2','8','0.2','—'],[],
 ['二、生图模型（¥ / 每张）'],['模型','名称','每张价格','介绍'],['OpenAI GPT Image'],['image-fixture','示例','0.05','说明'],['图片-中文','示例','0.2','说明'],[],
 ['三、生视频（¥ / 每秒）'],['模型','名称','480p','720p'],['video-fixture','示例','0.4','0.9'],['模型','名称','480p\n有参考','720p'],['video-fixture','示例','0.5','1'],['video-fixture','4–15 秒'],['说明'],['· 生成失败不扣费。']]
const parsedBrochure=parseSheet(readXlsx(createXlsx(brochure)))
assert.deepEqual(parsedBrochure.rows.map(r=>r.modelId),['claude-fixture','gemini-fixture'])
assert.equal(parsedBrochure.rows[1].prices.cacheWrite,null)
assert.deepEqual(parsedBrochure.skipped.map(r=>r.modelId),['image-fixture','图片-中文','video-fixture'])
assert.throws(()=>parseSheet(readXlsx(createXlsx([...brochure.slice(0,10),['二、生图模型（¥ / 每张）'],['模型','名称','每张价格','介绍'],['claude-fixture','x','1','y']]))),/同时出现/)
assert.throws(()=>validateSheet(readXlsx(createXlsx([['二、生图模型（¥ / 每张）'],['模型','输入','输出','缓存读取','缓存写入'],['img','1','1','','']]))),/不是元\/百万 Token/)
assert.throws(()=>validateSheet(readXlsx(createXlsx([['Price list (USD)'],HEADERS,['a','1','1','','']]))),/人民币/)
assert.throws(()=>validateSheet(readXlsx(createXlsx([HEADERS,['Claude'],['claude-only-id']]))),/价格/)
// Excel 二进制浮点：8.8 存为 8.800000000000001，应还原为 8.8。
const floatFiles=unzipSync(file)
floatFiles[path]=strToU8(strFromU8(floatFiles[path]).replace('<c r="B3" t="inlineStr"><is><t>11</t></is></c>','<c r="B3"><v>8.800000000000001</v></c>').replace('<c r="D4" t="inlineStr"><is><t>0.07</t></is></c>','<c r="D4"><v>0.07000000000000001</v></c>'))
const floats=validateSheet(readXlsx(zipSync(floatFiles)))
assert.equal(floats[0].prices.input,'8.800000');assert.equal(floats[1].prices.cacheRead,'0.070000')
console.log('价目表分节布局、非 Token 计价跳过清单、浮点还原通过')
console.log('XLSX 解析、空值与零价、重复模型、非法价格及公式拦截通过')
