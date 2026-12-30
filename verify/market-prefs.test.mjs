/** market-prefs.js 持久化与「最后一扇门不能关」回归。 */
import assert from 'node:assert/strict'
import { createMarketPrefs, DEFAULT_MARKET_PREFS, validateMarketPrefs } from '../plugin-market/lib/market-prefs.js'

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log(`  ✓ ${name}`) }
  catch (error) { failures.push({ name, message: error.message }); console.log(`  ✗ ${name}\n      ${error.message}`) }
}

console.log('\n[1] 默认值、校验与最后一扇门保护')
await check('默认 pluginsTab=true、sidebarEntry=false，且存储值里不含 channel 默认值', async () => {
  let stored = null
  const prefs = createMarketPrefs({
    dir: '/virtual/profile',
    readFile: async () => { if (stored === null) { const err = new Error('ENOENT'); err.code = 'ENOENT'; throw err } return stored },
    writeFile: async (path, content) => { stored = content }
  })
  assert.deepEqual(await prefs.read(), { pluginsTab: true, sidebarEntry: false })
  const saved = await prefs.write({ pluginsTab: true, sidebarEntry: true, channel: 'beta' })
  assert.equal(saved.ok, true)
  assert.equal(saved.value.channel, 'beta')
  assert.deepEqual(JSON.parse(stored), { pluginsTab: true, sidebarEntry: true, channel: 'beta' })
  assert.ok(prefs.filePath.endsWith('market-prefs.json') && prefs.filePath.includes('profile'))
})
await check('channel 未显式设置时 read/write 结果里 channel 均为 undefined（不写入 schema 默认值）', async () => {
  let stored = JSON.stringify({ pluginsTab: true, sidebarEntry: true, channel: 'dev' })
  const prefs = createMarketPrefs({
    filePath: '/x/prefs.json',
    readFile: async () => stored,
    writeFile: async (p, c) => { stored = c }
  })
  const cleared = await prefs.write({ channel: null })
  assert.equal(cleared.ok, true)
  assert.equal('channel' in cleared.value, false)
  assert.equal('channel' in JSON.parse(stored), false)
  const plain = await prefs.write({ pluginsTab: true })
  assert.equal('channel' in plain.value, false)
})
await check('validateMarketPrefs 拒绝把 pluginsTab 与 sidebarEntry 同时关掉（last-door-closed），且不写盘', async () => {
  let writes = 0
  let stored = JSON.stringify({ pluginsTab: true, sidebarEntry: false })
  const prefs = createMarketPrefs({
    filePath: '/x/prefs.json',
    readFile: async () => stored,
    writeFile: async (p, c) => { writes += 1; stored = c }
  })
  const bad = await prefs.write({ pluginsTab: false, sidebarEntry: false })
  assert.equal(bad.ok, false)
  assert.equal(bad.code, 'last-door-closed')
  assert.equal(typeof bad.message, 'string')
  assert.equal(writes, 0)
  assert.deepEqual(await prefs.read(), { pluginsTab: true, sidebarEntry: false })
  // 只关一个、另一个开着 → 允许
  const okOne = validateMarketPrefs({ pluginsTab: false }, { pluginsTab: true, sidebarEntry: true })
  assert.equal(okOne.ok, true)
  // 当前两扇门都开时，只传 pluginsTab:false 合并后 sidebarEntry 仍为 true，允许；若只传 sidebarEntry:false 而 pluginsTab 默认 true 也允许
  const direct = validateMarketPrefs({ pluginsTab: false, sidebarEntry: false })
  assert.equal(direct.ok, false)
})
await check('显式 filePath 优先于 dir；非法 JSON 读回默认值', async () => {
  const prefs = createMarketPrefs({ filePath: '/custom/p.json', dir: '/ignored', readFile: async () => '{bad json' })
  assert.equal(prefs.filePath, '/custom/p.json')
  assert.deepEqual(await prefs.read(), DEFAULT_MARKET_PREFS)
})

if (failures.length > 0) {
  console.log(`\nmarket-prefs：${passed}/${passed + failures.length} 通过`)
  process.exit(1)
}
console.log(`\nmarket-prefs：${passed}/${passed} 全通过`)