/** P2-1 搜索同义词扩展回归（双向 terms / 单向 broad / 整词边界 / 字面优先 / 同字段约束）。 */
import assert from 'node:assert/strict'
import { filterPlugins, normalizeItem, SEARCH_TERM_GROUPS, sortPlugins } from '../plugin-market/lib/catalog.js'

let passed = 0
const failures = []
function check(name, fn) {
  try { fn(); passed += 1; console.log(`  ✓ ${name}`) }
  catch (error) { failures.push({ name, message: error.message }); console.log(`  ✗ ${name}\n      ${error.message}`) }
}

const ids = (items) => items.map((item) => item.id)
const make = (name, extra = {}) => normalizeItem({ name, owner: 'o', description: extra.description ?? '', ...extra })

console.log('\n[1] 词表规模与排除规则')
check('双向同义词 25–40 组，且不含 model/key/推送/git 等高频泛词', () => {
  assert.ok(SEARCH_TERM_GROUPS.length >= 25 && SEARCH_TERM_GROUPS.length <= 40, `组数 ${SEARCH_TERM_GROUPS.length}`)
  const all = SEARCH_TERM_GROUPS.flat()
  for (const banned of ['model', 'key', '推送', 'git']) assert.equal(all.includes(banned), false, `不应包含 ${banned}`)
})

console.log('\n[2] 双向等价（terms）')
check('crash ↔ 闪退 ↔ 崩溃 双向互搜命中', () => {
  const items = [make('crash-guard'), make('helper', { description: { zh: '防止闪退问题', en: '' } }), make('bailout', { description: { zh: '处理崩溃日志', en: '' } }), make('unrelated')]
  assert.deepEqual(ids(filterPlugins(items, { query: 'crash' })), ['o/crash-guard', 'o/helper', 'o/bailout'])
  assert.deepEqual(ids(filterPlugins(items, { query: '崩溃' })), ['o/bailout', 'o/crash-guard', 'o/helper'])
  assert.deepEqual(ids(filterPlugins(items, { query: '闪退' })), ['o/helper', 'o/crash-guard', 'o/bailout'])
})
check('login ↔ 登录 ↔ 登陆、memory ↔ 记忆、screenshot ↔ 截图、proxy ↔ 代理', () => {
  const loginItems = [make('auth', { description: { zh: '一键登录', en: '' } })]
  assert.equal(filterPlugins(loginItems, { query: 'login' }).length, 1)
  assert.equal(filterPlugins(loginItems, { query: '登陆' }).length, 1)
  assert.equal(filterPlugins([make('memo-x', { description: '长期记忆库' })], { query: 'memory' }).length, 1)
  assert.equal(filterPlugins([make('shot-x', { description: { zh: '', en: 'take screenshot of page' } })], { query: '截图' }).length, 1)
  assert.equal(filterPlugins([make('net-x', { description: { zh: '', en: 'http proxy manager' } })], { query: '代理' }).length, 1)
})

console.log('\n[3] 单向泛化（broad）')
check('数据库 → sqlite 单向扩展，反向 sqlite 不扩到只写数据库的条目', () => {
  const items = [make('sql-tool', { description: 'embedded sqlite engine' }), make('db-gui', { description: '数据库管理界面' })]
  assert.deepEqual(ids(filterPlugins(items, { query: '数据库' })), ['o/db-gui', 'o/sql-tool'])
  assert.deepEqual(ids(filterPlugins(items, { query: 'sqlite' })), ['o/sql-tool'])
})

console.log('\n[4] 英文同义词整词边界（允许复数 s）')
check('英文同义词按整词匹配：ui 不命中 build/quick，network 不命中 subnetworks；screenshots 复数可命中', () => {
  assert.equal(filterPlugins([make('only-build', { description: 'build quick digital' })], { query: '界面' }).length, 0, 'build/quick/digital 里不能拼出 ui')
  assert.deepEqual(ids(filterPlugins([make('sub', { description: 'subnetwork helper' }), make('net', { description: 'network tools' })], { query: '网络' })), ['o/net'])
  assert.deepEqual(ids(filterPlugins([make('shots', { description: 'take screenshots easily' })], { query: '截图' })), ['o/shots'])
})

console.log('\n[5] 同一字段命中约束')
check('每个词各自必须在某一字段内命中，不跨字段拼接成词（name=beta、description=alpha 搜 betaalpha 不命中）', () => {
  assert.equal(filterPlugins([make('beta', { description: 'alpha' })], { query: 'betaalpha' }).length, 0)
  // 搜索词含换行/空白时被分词为多个查询词，多词之间仍是「与」语义
  assert.equal(filterPlugins([make('alpha-tool', { description: 'beta feature' })], { query: 'alpha\nbeta' }).length, 1)
})

console.log('\n[6] 字面命中优先')
check('全字面命中排在需要同义词命中的前面，各组内部保持输入顺序', () => {
  const items = [
    make('syn-1', { description: { zh: '闪退排查工具', en: '' } }),
    make('lit-1', { description: 'crash recovery tool' }),
    make('syn-2', { description: { zh: '崩溃分析助手', en: '' } }),
    make('lit-2', { description: 'crash monitor' }),
  ]
  assert.deepEqual(ids(filterPlugins(items, { query: 'crash' })), ['o/lit-1', 'o/lit-2', 'o/syn-1', 'o/syn-2'])
})

console.log('\n[7] 不改动 sortPlugins 显式排序语义')
check('sortPlugins 仍按显式 star 排序，不受 filterPlugins 字面优先分组影响', () => {
  const syn = make('syn', { description: '闪退恢复工具', stars: 100 })
  const lit = make('lit', { description: 'crash recovery', stars: 1 })
  assert.deepEqual(ids(sortPlugins([lit, syn], 'top')), ['o/syn', 'o/lit'])
})

if (failures.length > 0) {
  console.log(`\n搜索同义词：${passed}/${passed + failures.length} 通过，${failures.length} 失败`)
  process.exit(1)
}
console.log(`\n搜索同义词：${passed}/${passed} 全通过`)