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

await check('并发 24 次写不同字段/通道：串行读-合并-写不丢更新，结果与顺序执行一致', async () => {
  let stored = JSON.stringify({ pluginsTab: true, sidebarEntry: true, channel: 'stable' })
  let inFlight = 0
  let maxInFlight = 0
  const prefs = createMarketPrefs({
    filePath: '/x/concurrent.json',
    readFile: async () => stored,
    writeFile: async (p, c) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((r) => setTimeout(r, 1 + Math.floor(Math.random() * 4)))
      stored = c
      inFlight -= 1
    }
  })
  const patches = []
  const channels = ['beta', 'dev', null, 'stable']
  for (let i = 0; i < 24; i += 1) {
    patches.push(i % 2 === 0 ? { sidebarEntry: i % 6 === 0 ? false : true } : { channel: channels[i % 4] })
  }
  // 初始 pluginsTab=true 贯穿全程，最后一扇门始终开启
  const results = await Promise.all(patches.map((p) => prefs.write(p)))
  assert.ok(results.every((r) => r.ok === true))
  assert.equal(maxInFlight, 1, '并发 write 的写入段必须串行执行（maxInFlight=1）')
  // 用同一份初始值顺序重放同样的 patch 作为基准
  let expected = { pluginsTab: true, sidebarEntry: true, channel: 'stable' }
  for (let i = 0; i < patches.length; i += 1) {
    const ref = validateMarketPrefs(patches[i], expected)
    assert.equal(ref.ok, true)
    expected = ref.value
    assert.deepEqual(results[i].value, expected, '第 ' + i + ' 笔写返回的 value 必须基于前一笔写入后的状态')
  }
  assert.deepEqual(await prefs.read(), expected)
  assert.deepEqual(JSON.parse(stored), expected)
})

await check('单笔写抛错/落盘失败不会卡死队列，后续 write 与 read 继续正常处理', async () => {
  let stored = JSON.stringify({ pluginsTab: true, sidebarEntry: false })
  let failNext = true
  const prefs = createMarketPrefs({
    filePath: '/x/fail-once.json',
    readFile: async () => stored,
    writeFile: async (p, c) => {
      if (failNext) { failNext = false; throw new Error('simulated disk full') }
      await new Promise((r) => setTimeout(r, 2))
      stored = c
    }
  })
  await assert.rejects(prefs.write({ channel: 'beta' }), /simulated disk full/)
  const mid = await prefs.write({ channel: 'dev' })
  assert.equal(mid.ok, true)
  const after = await prefs.write({ channel: 'stable' })
  assert.equal(after.ok, true)
  assert.deepEqual(after.value, { pluginsTab: true, sidebarEntry: false, channel: 'stable' })
  assert.deepEqual(await prefs.read(), { pluginsTab: true, sidebarEntry: false, channel: 'stable' })
  assert.deepEqual(JSON.parse(stored), after.value)
})

await check('默认 IO（未注入 writeFile）：并发写采用临时文件 + rename 原子替换，落盘为合法 JSON 且无残留临时文件', async () => {
  const { mkdtemp, readFile, readdir, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(), 'dsh-market-prefs-'))
  try {
    const prefs = createMarketPrefs({ dir })
    const tasks = []
    for (let i = 0; i < 25; i += 1) {
      tasks.push(prefs.write(i % 3 === 0 ? { channel: 'beta' } : i % 3 === 1 ? { channel: null } : { sidebarEntry: i % 2 === 1 }))
    }
    const results = await Promise.all(tasks)
    assert.ok(results.every((r) => r.ok))
    const raw = await readFile(prefs.filePath, 'utf8')
    const parsed = JSON.parse(raw)
    assert.deepEqual(parsed, await prefs.read())
    const names = await readdir(dir)
    assert.deepEqual(names, ['market-prefs.json'], '目录中只保留目标文件，无残留 .tmp')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

if (failures.length > 0) {
  console.log(`\nmarket-prefs：${passed}/${passed + failures.length} 通过`)
  process.exit(1)
}
console.log(`\nmarket-prefs：${passed}/${passed} 全通过`)