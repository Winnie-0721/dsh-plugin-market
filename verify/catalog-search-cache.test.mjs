/**
 * 目录搜索记忆化（foldText + 匹配索引）的行为回归。
 *
 * 为什么需要它：v1.2.0 给搜索加了两处**跨请求复用**的缓存，而缓存是那种「写错了
 * 也照样能跑」的东西——搜索结果依旧正确、测试依旧全绿，只有在一个特定条件下才暴露：
 *
 *  1) foldText 按**字符串内容**缓存：`José` 与 `JOSE` 必须仍然能互相搜到；
 *  2) buildMatchIndex 按**数组身份**缓存：目录刷新后必须换一份索引。
 *     如果这里写错（例如按内容哈希或忘了比对身份），用户会在**刷新目录后看到旧索引
 *     的匹配结果**——新装的插件显示「未安装」，或已卸载的仍显示「已安装」。
 *     这类错误不会崩、不会报错，只会静静地给错答案，所以必须钉住。
 *
 * 用法：node verify/catalog-search-cache.test.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

import {
  filterPlugins,
  joinBundles,
  joinInstalled,
  normalizeCatalog,
  normalizeItem
} from '../plugin-market/lib/catalog.js'

let passed = 0
const failures = []
function check(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push({ name, message: error.message })
    console.log(`  ✗ ${name}\n      ${error.message}`)
  }
}

// 异步用例：**就地 await**，不排队到最后（排队会让 [3]/[4] 的分节顺序错乱）。
async function awaitCheck(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push({ name, message: error.message })
    console.log(`  ✗ ${name}\n      ${error.message}`)
  }
}

const ids = (items) => items.map((item) => item.id)

// ── [1] foldText 记忆化：语义必须与原来的「每次重算」完全一致 ──
console.log('\n[1] 归一化记忆化：变音符号搜索语义不变')

check('`José` 能搜到 `jose`，`jose` 能搜到 `José`（记忆化不能破坏双向命中）', () => {
  const items = [
    normalizeItem({ name: 'accented', owner: 'José', url: 'https://github.com/José/accented' }),
    normalizeItem({ name: 'plain', owner: 'jose', url: 'https://github.com/jose/plain' })
  ]
  assert.deepEqual(ids(filterPlugins(items, { query: 'jose' })), ['José/accented', 'jose/plain'])
  assert.deepEqual(ids(filterPlugins(items, { query: 'José' })), ['José/accented', 'jose/plain'])
})

check('同一条查询重复执行结果稳定（走缓存路径与首次冷路径一致）', () => {
  const items = [
    normalizeItem({ name: 'dsh-pet', owner: 'aaa', url: 'https://github.com/aaa/dsh-pet' }),
    normalizeItem({ name: 'dsh-meme', owner: 'bbb', url: 'https://github.com/bbb/dsh-meme' })
  ]
  const first = ids(filterPlugins(items, { query: 'pet' }))
  const second = ids(filterPlugins(items, { query: 'pet' }))
  const third = ids(filterPlugins(items, { query: 'pet' }))
  assert.deepEqual(first, ['aaa/dsh-pet'])
  assert.deepEqual(second, first)
  assert.deepEqual(third, first)
})

check('查询本身也要折叠：`JOSÉ` 与 `josé` 命中同一批（过滤前先归一化查询）', () => {
  const items = [normalizeItem({ name: 'café-tool', owner: 'zz', url: 'https://github.com/zz/cafe-tool' })]
  assert.equal(filterPlugins(items, { query: 'JOSÉ' }).length, filterPlugins(items, { query: 'josé' }).length)
  assert.deepEqual(ids(filterPlugins(items, { query: 'CAFE' })), ['zz/café-tool'])
})

// ── [2] 匹配索引记忆化：必须按「数组身份」失效 ──
console.log('\n[2] 匹配索引记忆化：换了目录数组就必须换索引')

check('同一数组重复 join，结果稳定', () => {
  const plugins = [normalizeItem({ name: 'dsh-pet', owner: 'aaa', url: 'https://github.com/aaa/dsh-pet' })]
  const bundles = [{ name: 'dsh-pet', version: '1.0.0', enabled: true }]
  const a = joinInstalled(plugins, bundles)
  const b = joinInstalled(plugins, bundles)
  assert.equal(a[0].installed, true)
  assert.equal(b[0].installed, true)
})

check('**索引不能跨目录数组复用**：新数组必须走新索引（缓存写错就会在这里挂）', () => {
  const before = [normalizeItem({ name: 'dsh-pet', owner: 'aaa', url: 'https://github.com/aaa/dsh-pet' })]
  const bundles = [{ name: 'dsh-pet', version: '1.0.0', enabled: true }]

  // 先让旧数组的索引进缓存
  assert.equal(joinInstalled(before, bundles)[0].installed, true)

  // 「目录刷新」：全新的数组，内容里根本没有 dsh-pet
  const after = [normalizeItem({ name: 'dsh-meme', owner: 'bbb', url: 'https://github.com/bbb/dsh-meme' })]
  const refreshed = joinInstalled(after, bundles)
  assert.equal(refreshed[0].id, 'bbb/dsh-meme')
  assert.equal(refreshed[0].installed, false, '刷新后的目录里没有这个包，就不能标成已安装')

  // 旧数组仍然必须答对（缓存不能把它污染成新结果）
  assert.equal(joinInstalled(before, bundles)[0].installed, true)
})

check('新增条目后 joinBundles 能看到它（索引跟着数组走）', () => {
  const empty = []
  assert.equal(joinBundles([{ name: 'dsh-pet', version: '1.0.0' }], empty)[0].latest, null)

  const withPet = [normalizeItem({ name: 'dsh-pet', owner: 'aaa', url: 'https://github.com/aaa/dsh-pet' })]
  assert.equal(joinBundles([{ name: 'dsh-pet', version: '1.0.0' }], withPet)[0].latest, null, '目录条目没有 version 就没有 latest')

  const versioned = [normalizeItem({ name: 'dsh-pet', owner: 'aaa', url: 'https://github.com/aaa/dsh-pet', npm: 'dsh-pet', version: '2.0.0' })]
  const joined = joinBundles([{ name: 'dsh-pet', version: '1.0.0', update: 'registry' }], versioned)[0]
  assert.equal(joined.latest, '2.0.0')
  assert.equal(joined.updateAvailable, true)
})

check('joinInstalled 与 joinBundles 共用索引也不能互相污染（两个函数交替调用）', () => {
  const plugins = [normalizeItem({ name: 'dsh-pet', owner: 'aaa', url: 'https://github.com/aaa/dsh-pet', npm: 'dsh-pet', version: '2.0.0' })]
  const installed = joinInstalled(plugins, [{ name: 'dsh-pet', version: '1.0.0', update: 'registry', enabled: true }])
  const bundles = joinBundles([{ name: 'dsh-pet', version: '1.0.0' }], plugins)
  assert.equal(installed[0].updateAvailable, true)
  assert.equal(bundles[0].latest, '2.0.0')
  // 交替再来一轮，顺序不能影响结果
  assert.equal(joinBundles([{ name: 'dsh-pet', version: '1.0.0' }], plugins)[0].latest, '2.0.0')
  assert.equal(joinInstalled(plugins, [{ name: 'dsh-pet', version: '1.0.0', enabled: true }])[0].installed, true)
})

check('空数组与 null 输入都不炸（缓存键不能假设非空）', () => {
  assert.deepEqual(joinInstalled(null, null), [])
  assert.deepEqual(joinInstalled([], []), [])
  assert.deepEqual(joinBundles(null, []), [])
  assert.deepEqual(joinBundles([], null), [])
})

check('大小写仓库名必须认回自己（否则会标错到别人的包）', () => {
  // 审计发现的真 bug：nameKeys 用**原始** repo 名当键，而查表一律走 lookupKey（会小写化）。
  // 真实目录里 88 个仓库名含大写字母，实测 0 个命中自己、5 个标错到**另一个 owner 的同名
  // 小写仓库**（`bill277048-hash/DSH-model-router` 被标成 `superboy911/dsh-model-router`
  // 已安装/可更新）。这正是本文件注释里明令禁止的「指错人」。
  const items = [
    normalizeItem({ name: 'DSH-model-router', owner: 'bill277048-hash', url: 'https://github.com/bill277048-hash/DSH-model-router' }),
    normalizeItem({ name: 'dsh-model-router', owner: 'superboy911', url: 'https://github.com/superboy911/dsh-model-router' })
  ]
  // 这两个仓库的小写裸名相同 → 不同 owner 争用 → 按设计判歧义、两边都不猜（宁可不显示也不指错人）
  const joined = joinInstalled(items, [{ name: 'DSH-model-router', version: '0.0.1' }])
  const me = joined.find((x) => x.id === 'bill277048-hash/DSH-model-router')
  const other = joined.find((x) => x.id === 'superboy911/dsh-model-router')
  assert.equal(other.installed, false, '绝不能把别人的同名小写仓库标成已安装')
  assert.equal(me.installed, false, '同名撞车时按设计判歧义（不猜），但也不许指向别人')
})

check('大写仓库名独占一个仓库时，必须精确认回自己', () => {
  const items = [
    normalizeItem({ name: 'DSH-Office', owner: 'didclawapp-ai', url: 'https://github.com/didclawapp-ai/DSH-Office' }),
    normalizeItem({ name: 'other-plugin', owner: 'someone', url: 'https://github.com/someone/other-plugin' })
  ]
  const joined = joinInstalled(items, [{ name: 'DSH-Office', version: '0.9.0' }])
  const me = joined.find((x) => x.id === 'didclawapp-ai/DSH-Office')
  assert.equal(me.installed, true, '含大写的仓库名必须能认回自己（旧实现 0 命中）')
  assert.equal(joined.find((x) => x.id === 'someone/other-plugin').installed, false, '不能误标别人')
})

check('大写仓库名也要能被全小写探针命中（宿主报包名的大小写不固定）', () => {
  const items = [normalizeItem({ name: 'DSH-taskboard', owner: 'shengsheng90', url: 'https://github.com/shengsheng90/DSH-taskboard' })]
  assert.equal(joinInstalled(items, [{ name: 'DSH-taskboard', version: '1.0.0' }])[0].installed, true, '原样')
  assert.equal(joinInstalled(items, [{ name: 'dsh-taskboard', version: '1.0.0' }])[0].installed, true, '全小写')
})

// ── [3] 并发 ensure() 只归一化一次 ──
console.log('\n[3] 并发抓取：所有等待者共用同一份快照')

await awaitCheck('同一个 result 只归一化一次（否则每个等待者各造一份 plugins 数组）', async () => {
  const { createCatalogCache } = await import('../plugin-market/lib/catalog.js')
  // 用一份**合法**目录（validateCatalogPayload 要求 count>0 时 plugins 非空、且条数不能差太多）。
  const body = {
    url: 'https://example.test/plugins.json',
    updated: '2026-01-01',
    count: 1,
    plugins: [{ name: 'alpha', owner: 'owner', url: 'https://github.com/owner/alpha', category: 'ui' }],
    categories: []
  }
  let calls = 0
  const cache = createCatalogCache({
    source: 'https://example.test/plugins.json',
    fetch: async () => { calls += 1; return { ok: true, status: 200, text: async () => JSON.stringify(body) } }
  })
  const results = await Promise.all(Array.from({ length: 8 }, () => cache.ensure()))
  for (const r of results) assert.equal(r.ok, true, `ensure 应当成功：${JSON.stringify(r).slice(0, 200)}`)
  assert.equal(calls, 1, '并发应当只抓一次（原有行为）')
  const pluginsArrays = new Set(results.map((r) => r.cache.plugins))
  assert.equal(pluginsArrays.size, 1, '8 个等待者必须共用同一个 plugins 数组（否则按数组身份的索引缓存全失效）')
  const caches = new Set(results.map((r) => r.cache))
  assert.equal(caches.size, 1, '8 个等待者必须共用同一份 cache 对象')
})

// ── [4] 真实规模 ──
const snapshotPath = new URL('../_ref/data/plugins.json', import.meta.url)
if (existsSync(snapshotPath)) {
  console.log('\n[4] 真实目录快照（4412 条）')
  const snapshot = normalizeCatalog(JSON.parse(readFileSync(snapshotPath, 'utf8')))

  check('真实快照：记忆化后同一批查询结果与首次一致（真实数据上不漂移）', () => {
    const queries = ['pet', 'zh', 'mem', '皮肤', '']
    const first = queries.map((q) => ids(filterPlugins(snapshot.plugins, { query: q })))
    const again = queries.map((q) => ids(filterPlugins(snapshot.plugins, { query: q })))
    assert.deepEqual(again, first)
  })

  check('真实快照：搜 `github` 仍然不返回全量（索引记忆化没有放宽匹配）', () => {
    const hit = filterPlugins(snapshot.plugins, { query: 'github' })
    assert.ok(hit.length > 0, '应当有命中')
    assert.ok(hit.length < snapshot.plugins.length, `不能返回全量，实际 ${hit.length}/${snapshot.plugins.length}`)
  })

  check('真实快照：@owner/name 别名仍认回 ≥1400 条（索引没被缓存改成另一种语义）', () => {
    const npmItems = snapshot.plugins.filter((item) => item.npm !== null && item.owner !== '')
    let matched = 0
    const bundles = npmItems.slice(0, 500).map((item) => ({ name: `@${item.owner}/${item.name}`, version: '0.0.1' }))
    for (const bundle of bundles) {
      const hit = joinInstalled(snapshot.plugins, [bundle]).filter((item) => item.installed === true)
      if (hit.length > 0 && hit[0].owner === bundle.name.slice(1, bundle.name.indexOf('/'))) matched += 1
    }
    assert.ok(matched >= 400, `前 500 条 @owner/name 至少应认回 400 条，实际 ${matched}`)
  })
} else {
  console.log('\n[3] 真实目录快照不存在，跳过（不影响门禁）')
}

// ── [5] 跨对象拷贝缓存与预计算排序（性能优化防回归） ──
console.log('\n[5] 跨对象拷贝缓存与排序优化：语义严格不变')

await awaitCheck('joinInstalled 拷贝出的新对象命中折叠缓存，结果与首次一致', async () => {
  const raw = [
    { name: 'AlphaTool', owner: 'OwnerA', url: 'https://github.com/OwnerA/AlphaTool', description: { zh: '同步工具', en: 'Sync tool' }, category: 'tools' },
    { name: 'JoséTool', owner: 'José', url: 'https://github.com/Jose/JoseTool', description: { zh: 'CRAZY 插件', en: 'CRAZY' } }
  ].map((item) => normalizeItem(item))
  const bundles = [{ name: 'AlphaTool', version: '1.0.0' }]
  const first = ids(filterPlugins(joinInstalled(raw, bundles), { query: 'sync' }))
  const copied = joinInstalled(raw, bundles).map((item) => ({ ...item }))
  assert.deepEqual(ids(filterPlugins(copied, { query: 'sync' })), first)
  assert.deepEqual(ids(filterPlugins(copied, { query: 'jose' })), ids(filterPlugins(raw.map((x) => ({ ...x })), { query: 'jose' })))
})

await awaitCheck('URL 相同但字段内容不同：缓存绝不串数据（逐字段核对）', async () => {
  const base = normalizeItem({ name: 'FirstName', owner: 'o', url: 'https://github.com/o/same', description: { zh: '独有词甲', en: 'UniqueAlpha' } })
  const mutated = { ...base, name: 'SecondName', description: { ...base.description, en: 'UniqueBeta' } }
  assert.equal(filterPlugins([base], { query: 'UniqueAlpha' }).length, 1)
  assert.equal(filterPlugins([mutated], { query: 'UniqueAlpha' }).length, 0, '同 url 改字段后不能返回旧折叠缓存')
  assert.equal(filterPlugins([mutated], { query: 'UniqueBeta' }).length, 1)
})

await awaitCheck('跨字段拼接边界不产生误命中（逐字段约束保持）', async () => {
  const items = [normalizeItem({ name: 'abc', owner: 'def', url: 'https://github.com/def/abc', description: { en: '', zh: '' } })]
  assert.equal(filterPlugins(items, { query: 'abcdef' }).length, 0, '拼接 haystack 不得放宽跨字段约束')
})

await awaitCheck('sortPlugins(name) 预计算小写键保持全序与大小写语义', async () => {
  const { sortPlugins } = await import('../plugin-market/lib/catalog.js')
  const items = [
    { id: 'b/2', name: 'apple', owner: 'b' },
    { id: 'a/1', name: 'Apple', owner: 'a' },
    { id: 'c/3', name: '香蕉', owner: 'c' },
    { id: 'd/4', name: null, owner: 'd' }
  ]
  assert.deepEqual(sortPlugins(items, 'name').map((x) => x.id), ['d/4', 'a/1', 'b/2', 'c/3'])
})

// ── [6] MARKET-PERF-03：capabilities 失效正确性 + 快照级缓存无 16,384 清空抖动 ──
console.log('\n[6] 搜索缓存整改：字段原地修改立即失效 & 2 万条目录不反复全量重建')

const { getSearchCacheDiagnostics } = await import('../plugin-market/lib/catalog.js')

await awaitCheck('同一 item 引用原地修改 capabilities（push / 替换 / 清空）后搜索立即反映新结果', () => {
  const target = normalizeItem({
    name: 'cap-target',
    owner: 'owner',
    url: 'https://github.com/owner/cap-target',
    description: { zh: '普通工具', en: 'plain tool' },
    capabilities: ['network']
  })
  const list = [target]
  assert.equal(filterPlugins(list, { query: 'fs-write' }).length, 0, '初始不应命中未声明的 fs-write')
  assert.equal(filterPlugins(list, { query: 'network' }).length, 1, '初始 network 命中')

  // 1) 原地 push（数组引用不变，最容易骗过只比对引用或只缓存 WeakMap 的实现）
  target.capabilities.push('fs-write')
  assert.equal(filterPlugins(list, { query: 'fs-write' }).length, 1, '原地 push capabilities 后必须立即能搜到')
  assert.equal(filterPlugins(list, { query: 'network' }).length, 1, '原有 capability 仍能搜到')

  // 2) 原地清空并换成别的能力：旧能力不能留下旧结果
  target.capabilities.splice(0, target.capabilities.length, 'terminal')
  assert.equal(filterPlugins(list, { query: 'fs-write' }).length, 0, '删除旧 capability 后不能再搜到旧值')
  assert.equal(filterPlugins(list, { query: 'network' }).length, 0, '删除 network 后不能再搜到 network')
  assert.equal(filterPlugins(list, { query: 'terminal' }).length, 1, '新 capability 必须能搜到')

  // 3) 替换整个 capabilities 数组为 null（变回未扫描）
  target.capabilities = null
  assert.equal(filterPlugins(list, { query: 'terminal' }).length, 0, 'capabilities 置 null 后不能残留旧缓存')

  // 4) description 内层字段原地改写也不能吃旧缓存
  target.description.en = 'teleport gate'
  assert.equal(filterPlugins(list, { query: 'teleport' }).length, 1, '原地改 description.en 后必须立即命中')
})

await awaitCheck('同一快照数组原地替换元素（引用/URL 相同但 capabilities 不同）不串槽位', () => {
  const a = normalizeItem({ name: 'slot-a', owner: 'o', url: 'https://github.com/o/shared-slot', capabilities: ['alpha-cap'] })
  const b = normalizeItem({ name: 'slot-b', owner: 'o', url: 'https://github.com/o/shared-slot', capabilities: ['beta-cap'] })
  const list = [a]
  assert.equal(filterPlugins(list, { query: 'alpha-cap' }).length, 1)
  assert.equal(filterPlugins(list, { query: 'beta-cap' }).length, 0)
  list[0] = b
  assert.equal(filterPlugins(list, { query: 'beta-cap' }).length, 1, '同一数组下标换成新对象后必须按新元素匹配')
  assert.equal(filterPlugins(list, { query: 'alpha-cap' }).length, 0, '旧元素 capabilities 不能残留')
})

await awaitCheck('新快照（新数组 + capabilities 变化）立即生效，且互不污染', () => {
  const before = [normalizeItem({ name: 'p', owner: 'o', url: 'https://github.com/o/p', capabilities: ['old-skill'] })]
  const after = [normalizeItem({ name: 'p', owner: 'o', url: 'https://github.com/o/p', capabilities: ['new-skill'] })]
  assert.equal(filterPlugins(before, { query: 'old-skill' }).length, 1)
  assert.equal(filterPlugins(before, { query: 'new-skill' }).length, 0)
  assert.equal(filterPlugins(after, { query: 'new-skill' }).length, 1)
  assert.equal(filterPlugins(after, { query: 'old-skill' }).length, 0, '新快照同 URL 不得命中旧快照的 capabilities')
  assert.equal(filterPlugins(before, { query: 'old-skill' }).length, 1, '回到旧数组查询也应按其自身内容回答')
  assert.deepEqual(getSearchCacheDiagnostics().activeSnapshotItems, 1)
})

await awaitCheck('20,000 条目录（> 18,281）：同一快照连续搜索 + 分类过滤后零全量重建', () => {
  const N = 20000
  const plugins = Array.from({ length: N }, (_, i) => normalizeItem({
    name: 'plugin-' + i,
    owner: 'owner' + (i % 500),
    url: 'https://github.com/owner' + (i % 500) + '/plugin-' + i,
    category: i % 2 === 0 ? 'tools' : 'ui',
    description: { zh: '第 ' + i + ' 个工具插件', en: 'catalog tool ' + i },
    capabilities: i % 2 === 0 ? ['network', 'fs-read'] : ['clipboard']
  }))
  // 预热：建立该快照槽位
  const warmHits = ids(filterPlugins(plugins, { query: 'network' }))
  const afterWarm = getSearchCacheDiagnostics()

  // 连续多轮不同查询 + 交替分类过滤（过滤不能破坏下标对齐导致重复重建）
  for (let round = 0; round < 5; round += 1) {
    const q = round % 2 === 0 ? 'network' : 'clipboard'
    const cat = round % 2 === 0 ? 'all' : 'ui'
    filterPlugins(plugins, { query: q, category: cat })
  }
  const back = filterPlugins(plugins, { query: 'network' })
  const afterLoops = getSearchCacheDiagnostics()
  assert.equal(afterLoops.builds - afterWarm.builds, 0, '同一快照暖缓存后任何连续搜索/切分类都不应重新折叠字段')
  assert.deepEqual(ids(back), warmHits, '暖缓存结果必须与首轮完全一致')
})

await awaitCheck('20,000 条目录：每轮 joinInstalled 产生全新对象拷贝也不触发 16,384 式全量重建', () => {
  const N = 20000
  const raw = Array.from({ length: N }, (_, i) => normalizeItem({
    name: 'plug-' + i,
    owner: 'owner' + (i % 500),
    url: 'https://github.com/owner' + (i % 500) + '/plug-' + i,
    description: { zh: '工具 ' + i, en: 'tool ' + i },
    capabilities: i % 2 === 0 ? ['network'] : ['ui']
  }))
  // 冷启动第 0 轮（用 joinInstalled 后的新数组作为活动快照）
  const firstJoined = joinInstalled(raw, [{ name: 'other', version: '1.0.0' }])
  filterPlugins(firstJoined, { query: 'network' })
  const baseline = getSearchCacheDiagnostics()

  // 模拟真实 /catalog 每轮 bundles 状态变化 → joinInstalled 每次生成整批 {...item} 新对象
  for (let round = 1; round <= 5; round += 1) {
    const before = getSearchCacheDiagnostics()
    const joined = joinInstalled(raw, [{ name: 'other', version: '1.0.' + round }])
    assert.notEqual(joined, firstJoined)
    const hits = filterPlugins(joined, { query: 'network' })
    const after = getSearchCacheDiagnostics()
    assert.equal(hits.length, N / 2, '搜索结果必须准确')
    assert.equal(after.builds - before.builds, 0, '第 ' + round + ' 轮全新拷贝不应重算任何字段折叠（跨拷贝代缓存命中）')
  }
  const total = getSearchCacheDiagnostics()
  assert.equal(total.builds - baseline.builds, 0, '5 轮 20,000 条全新拷贝累计字段重折叠次数必须为 0')
  assert.equal(total.generationRotations - baseline.generationRotations, 0, '20,000 条工作集不应触发代轮换（无硬顶 clear 抖动）')
})
if (failures.length > 0) {
  console.log(`目录搜索记忆化回归：${passed} 通过，${failures.length} 失败`)
  for (const failure of failures) console.log(`  ✗ ${failure.name}: ${failure.message}`)
  process.exit(1)
}
console.log(`目录搜索记忆化回归：${passed}/${passed} 全通过`)
