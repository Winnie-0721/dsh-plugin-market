/**
 * OPT-2 回归：分片目录按 sha256 增量复用 + 清单/单体 ETag + SWR（stale-while-revalidate）。
 *
 * 这套缓存是「写错了也照样能跑」的东西——只有特定条件才暴露，所以每条都钉一个可观测结论：
 *   - 命中分片的 sha256 时：**不发 HTTP、不重复 JSON.parse/校验**（用 fetch 调用计数 + 对象身份证明）；
 *   - 全部分片命中时：**跳过 normalizeCatalog**（复用同一份规范化快照的 plugins 数组）；
 *   - TTL 到期：ensure() **立即**返回旧缓存并在后台再验证，in-flight 复用（并发只抓一次）；
 *   - refresh() 仍然是同步强刷，失败如实报错；
 *   - 清单 / 单体 URL 的 ETag + If-None-Match：304 复用缓存并刷新 fetchedAt；
 *   - 任何一片失败 = 整体失败，绝不返回部分目录。
 *
 * 全程注入 fetch，不联网、不起服务。
 *
 * 用法：node verify/catalog-shard-cache.test.mjs
 */
import assert from 'node:assert/strict'

import { manifestDocument, sha256Hex, splitShards } from '../plugin-market/lib/catalog-shard.js'
import { readCatalogFromShards } from '../plugin-market/lib/catalog-shard-fetch.js'
import { createCatalogCache } from '../plugin-market/lib/catalog.js'

let passed = 0
const failures = []
async function check(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push({ name, message: error.message })
    console.log(`  ✗ ${name}\n      ${error.message}`)
  }
}

function makeItems(spec) {
  const items = []
  for (const [category, count] of Object.entries(spec)) {
    for (let i = 0; i < count; i += 1) {
      items.push({ name: `dsh-${category}-${i}`, owner: 'o', category, url: `https://github.com/o/${category}-${i}`, stars: i })
    }
  }
  return items
}

function buildFixture(items, options = {}) {
  const { shards, total } = splitShards(items, { targetBytes: options.targetBytes ?? 10 * 1024 * 1024 })
  const manifest = manifestDocument({
    updated: options.updated ?? '2026-11-11',
    count: total,
    categories: { ui: { zh: 'UI', en: 'UI' } },
    shards: shards.map((s) => ({
      id: s.id,
      part: s.part,
      count: s.count,
      bytes: s.bytes,
      sha256: sha256Hex(Buffer.from(s.body))
    }))
  })
  return { shards, manifest }
}

const shardKey = (s) => `${s.id}.${s.part}`

/**
 * 可变的假服务端：支持清单/分片的 ETag 与 304、单点失败注入、请求记录与正文读取计数。
 * `etag` 默认按内容 sha 生成；`state.force304` 可强制某路径回 304（用来测「清单说变了、服务端说没变」）。
 */
function makeServer(manifest, shards, base) {
  const state = {
    manifest,
    manifestEtag: '"m1"',
    shards: new Map(),
    failManifest: false,
    failShards: new Map(), // key -> status
    force304: new Set(), // url path 片段
    delayMs: 0,
    calls: [],
    manifestBodyReads: 0,
    shardBodyReads: 0
  }
  const setShards = (list) => {
    state.shards.clear()
    for (const s of list) {
      state.shards.set(shardKey(s), {
        body: s.body,
        etag: `"s-${shardKey(s)}-${sha256Hex(Buffer.from(s.body)).slice(0, 8)}"`
      })
    }
  }
  setShards(shards)

  function respond(status, body, etag, counter) {
    const headers = {
      get(name) {
        const key = String(name).toLowerCase()
        if (key === 'etag') return etag ?? null
        if (key === 'content-length') return body === null || body === undefined ? null : String(Buffer.byteLength(body))
        return null
      }
    }
    if (status !== 200) return { ok: false, status, headers, body: null }
    const bytes = Buffer.from(body, 'utf8')
    return {
      ok: true,
      status: 200,
      headers,
      body: {
        getReader() {
          let sent = false
          return {
            async read() {
              if (sent) return { done: true }
              sent = true
              counter()
              return { done: false, value: bytes }
            },
            async cancel() {}
          }
        }
      }
    }
  }

  async function fetchImpl(url, init = {}) {
    const href = String(url)
    const headers = init.headers ?? {}
    state.calls.push({ url: href, ifNoneMatch: headers['if-none-match'] ?? null })
    if (state.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, state.delayMs))
    const isManifest = href.endsWith('/catalog.json')
    if (isManifest) {
      if (state.failManifest) return respond(500, null, null, () => {})
      if (state.force304.has('manifest')) return respond(304, null, state.manifestEtag, () => {})
      if (headers['if-none-match'] && state.manifestEtag !== null && headers['if-none-match'] === state.manifestEtag) {
        return respond(304, null, state.manifestEtag, () => {})
      }
      return respond(200, JSON.stringify(state.manifest), state.manifestEtag, () => { state.manifestBodyReads += 1 })
    }
    const tail = href.slice(href.lastIndexOf('/') + 1).replace(/\.json$/, '')
    if (state.force304.has(tail)) return respond(304, null, state.shards.get(tail)?.etag ?? null, () => {})
    if (state.failShards.has(tail)) return respond(state.failShards.get(tail), null, null, () => {})
    const entry = state.shards.get(tail)
    if (entry === undefined) return respond(404, null, null, () => {})
    return respond(200, entry.body, entry.etag, () => { state.shardBodyReads += 1 })
  }

  return {
    fetch: fetchImpl,
    state,
    base,
    setShards,
    resetCalls() {
      state.calls.length = 0
      state.manifestBodyReads = 0
      state.shardBodyReads = 0
    },
    manifestCalls() {
      return state.calls.filter((c) => c.url.endsWith('/catalog.json'))
    },
    shardCalls() {
      return state.calls.filter((c) => !c.url.endsWith('/catalog.json'))
    }
  }
}

/** 等后台再验证落地（refreshing() 变 false），带超时。 */
async function settle(cache, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  // 先让出一拍：ensure() 同步返回后 inflight 已经建立。
  await new Promise((resolve) => setTimeout(resolve, 1))
  while (cache.refreshing() === true && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
  assert.equal(cache.refreshing(), false, '后台再验证应在超时内落地')
}

// ────────────────────────────────────────────────────────────────────────────
console.log('\n[1] 分片 sha256 增量复用（readCatalogFromShards）')

await check('首次拉取：所有分片都发 HTTP，shardCache 被填满（sha256/bytes/etag/plugins）', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  const shardCache = {}
  const out = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  assert.equal(out.ok, true, out.reason)
  assert.equal(out.reused, false)
  assert.equal(out.reusedShards, 0)
  assert.equal(out.fetchedShards, shards.length)
  assert.equal(server.shardCalls().length, shards.length)
  assert.deepEqual(Object.keys(shardCache).sort(), shards.map(shardKey).sort())
  for (const entry of manifest.shards) {
    const cached = shardCache[`${entry.id}.${entry.part}`]
    assert.equal(cached.sha256, entry.sha256, '缓存要记清单里的 sha256')
    assert.equal(cached.bytes, entry.bytes)
    assert.equal(cached.plugins.length, entry.count)
    assert.equal(typeof cached.etag, 'string', '分片响应的 ETag 也要记下（供 sha 变化时条件请求）')
  }
  // 返回的 plugins 与缓存里的是同一批对象（没有二次解析/拷贝）
  const cachedUi = shardCache['ui.1'].plugins
  assert.ok(out.raw.plugins.some((p) => p === cachedUi[0]), '组装结果应直接引用缓存里已解析的条目对象')
})

await check('第二次：分片全部命中 ⇒ 不发任何分片 HTTP，reused:true，复用同一批 plugins 对象', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  const shardCache = {}
  await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  const cachedPlugins = Object.values(shardCache).flatMap((c) => c.plugins)
  server.resetCalls()
  const out = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  assert.equal(out.ok, true, out.reason)
  assert.equal(out.reused, true, '所有分片都命中时必须标记 reused:true（上层据此跳过 normalizeCatalog）')
  assert.equal(out.reusedShards, shards.length)
  assert.equal(out.fetchedShards, 0)
  assert.equal(server.shardCalls().length, 0, '命中的分片不许再发 HTTP')
  assert.equal(server.manifestCalls().length, 1, '清单仍要请求一次（拿最新 sha256）')
  assert.equal(out.raw.plugins.length, items.length)
  for (const p of out.raw.plugins) assert.ok(cachedPlugins.includes(p), '每条都应是缓存里已解析对象（没有重新 JSON.parse）')
})

await check('只有一片 sha256 变了 ⇒ 只拉那一片，其余分片命中缓存（不重算/不重解析）', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  const shardCache = {}
  await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  const oldToolsPlugins = shardCache['tools.1'].plugins
  // 上游更新：ui 多了一条，tools 没变
  const newItems = makeItems({ ui: 4, tools: 2 })
  const next = buildFixture(newItems)
  server.state.manifest = next.manifest
  server.state.manifestEtag = '"m2"'
  server.setShards(next.shards)
  server.resetCalls()
  const out = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  assert.equal(out.ok, true, out.reason)
  assert.equal(out.reused, false, '有一片新取时不能标记 reused')
  assert.equal(out.reusedShards, shards.length - 1)
  assert.equal(out.fetchedShards, 1)
  assert.equal(server.shardCalls().length, 1, '只应请求变化的那一片')
  assert.ok(server.shardCalls()[0].url.endsWith('/shards/ui.1.json'), `实际请求：${server.shardCalls()[0].url}`)
  assert.equal(shardCache['tools.1'].plugins, oldToolsPlugins, '未变分片的缓存对象应原样复用')
  assert.equal(out.raw.plugins.length, newItems.length)
  assert.ok(out.raw.plugins.some((p) => p.name === 'dsh-ui-3'), '变化分片的新内容要进入组装结果')
  assert.equal(shardCache['ui.1'].sha256, next.manifest.shards.find((s) => s.id === 'ui').sha256)
})

await check('缓存条目不完整（sha256 不符 / plugins 非数组 / 条数不符）⇒ 不命中，正常重拉', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  const shardCache = {}
  await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  const entryOf = (id) => manifest.shards.find((s) => s.id === id)
  // ui.1：sha256 是旧的（任意别的值）
  shardCache['ui.1'] = { ...shardCache['ui.1'], sha256: '0'.repeat(64) }
  // tools.1：plugins 不是数组
  shardCache['tools.1'] = { ...shardCache['tools.1'], plugins: 'not-an-array' }
  server.resetCalls()
  const out = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  assert.equal(out.ok, true, out.reason)
  assert.equal(server.shardCalls().length, 2, '两个坏缓存条目都必须重拉')
  assert.equal(out.fetchedShards, 2)
  assert.equal(out.reusedShards, 0)
  // 再构造：sha256 与 bytes 都对，但 plugins 长度与清单 count 不符
  shardCache['ui.1'] = { ...shardCache['ui.1'], plugins: [shardCache['ui.1'].plugins[0]] }
  server.resetCalls()
  const again = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  assert.equal(again.ok, true, again.reason)
  assert.equal(server.shardCalls().length, 1, '条数不符的缓存条目不能被当作命中')
  assert.ok(server.shardCalls()[0].url.endsWith('/shards/ui.1.json'))
  assert.equal(shardCache['ui.1'].plugins.length, entryOf('ui').count)
})

await check('清单说 sha256 变了、服务端却回 304 ⇒ 整体失败（shard-integrity），绝不拿旧片冒充', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  const shardCache = {}
  await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  const oldUi = shardCache['ui.1']
  // 上游把 ui 改了：清单里的 sha256 变了
  const next = buildFixture(makeItems({ ui: 4, tools: 2 }))
  server.state.manifest = next.manifest
  server.state.manifestEtag = '"m2"'
  server.setShards(next.shards)
  server.state.force304.add('ui.1')
  server.resetCalls()
  const out = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  assert.equal(out.ok, false, '清单与服务端互相矛盾必须整体失败')
  assert.equal(out.kind, 'shard-integrity')
  assert.match(out.reason, /304/)
  assert.equal(server.shardCalls().length, 1, '只有 sha 变化的那片会被请求（带条件）')
  assert.equal(server.shardCalls()[0].ifNoneMatch, oldUi.etag, '条件请求要带上次该片的 ETag')
  assert.equal(shardCache['ui.1'], oldUi, '失败时不得用旧片覆盖/污染缓存')
})

await check('部分命中 + 另一片 404 ⇒ 整体失败，已命中分片不发 HTTP，不返回部分目录', async () => {
  const items = makeItems({ ui: 3, tools: 2, fun: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  const shardCache = {}
  await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  // 把 fun.1 从缓存拿掉并让服务端 404：它必须被拉取并失败；其余分片仍命中
  delete shardCache['fun.1']
  server.state.failShards.set('fun.1', 404)
  server.resetCalls()
  const out = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  assert.equal(out.ok, false, '缺片必须整体失败')
  assert.match(out.reason, /fun\.1/)
  assert.equal(out.raw, undefined, '失败时绝不能带出部分目录')
  assert.equal(server.shardCalls().length, 1, '只有缺失的那片发 HTTP；命中的两片不发')
  assert.ok(server.shardCalls()[0].url.endsWith('/shards/fun.1.json'))
})

await check('成功组装后清理陈旧分片缓存；失败路径不清理（也不污染）', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  const shardCache = { 'ghost.1': { sha256: 'f'.repeat(64), bytes: 1, plugins: [] } }
  const out = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  assert.equal(out.ok, true, out.reason)
  assert.equal(shardCache['ghost.1'], undefined, '清单里没有的陈旧分片缓存应在成功后被清理')
  // 失败路径：清单 500，不应清理已有缓存
  shardCache['ghost.1'] = { sha256: 'f'.repeat(64), bytes: 1, plugins: [] }
  server.state.failManifest = true
  const failed = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache })
  assert.equal(failed.ok, false)
  assert.ok(shardCache['ghost.1'] !== undefined, '失败路径不清理缓存')
  assert.ok(shardCache['ui.1'] !== undefined && shardCache['tools.1'] !== undefined)
})

// ────────────────────────────────────────────────────────────────────────────
console.log('\n[2] 清单 ETag / If-None-Match')

await check('首次清单请求不带 if-none-match；ETag 与清单对象进入 manifestCache', async () => {
  const items = makeItems({ ui: 3 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  const manifestCache = {}
  const out = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, manifestCache })
  assert.equal(out.ok, true, out.reason)
  assert.equal(server.manifestCalls()[0].ifNoneMatch, null, '首次没有 ETag，不能发 if-none-match')
  assert.equal(manifestCache.etag, '"m1"')
  assert.deepEqual(manifestCache.manifest, manifest)
  assert.equal(out.manifestReused, false)
})

await check('第二次带 if-none-match；304 ⇒ 不读正文、不解析、复用清单，分片全命中时只剩清单 1 次 HTTP', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  const shardCache = {}
  const manifestCache = {}
  await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache, manifestCache })
  server.resetCalls()
  const out = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, shardCache, manifestCache })
  assert.equal(out.ok, true, out.reason)
  assert.equal(out.manifestReused, true, '304 时清单应被复用')
  assert.equal(out.reused, true, '分片全命中')
  assert.equal(server.manifestCalls().length, 1)
  assert.equal(server.manifestCalls()[0].ifNoneMatch, '"m1"', '条件请求要带上一次的 ETag')
  assert.equal(server.state.manifestBodyReads, 0, '304 没有正文可读，也不该读')
  assert.equal(server.shardCalls().length, 0, '分片全命中时零分片 HTTP')
  assert.equal(server.state.shardBodyReads, 0)
  assert.equal(out.raw.plugins.length, items.length)
})

await check('清单 200 新 ETag ⇒ manifestCache 更新为新清单与新 ETag（下一次条件请求用新值）', async () => {
  const items = makeItems({ ui: 3 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  const manifestCache = {}
  await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, manifestCache })
  const next = buildFixture(makeItems({ ui: 4 }))
  server.state.manifest = next.manifest
  server.state.manifestEtag = '"m2"'
  server.setShards(next.shards)
  server.resetCalls()
  const out = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, manifestCache })
  assert.equal(out.ok, true, out.reason)
  assert.equal(server.manifestCalls()[0].ifNoneMatch, '"m1"', '本次仍用旧 ETag 发条件请求')
  assert.equal(manifestCache.etag, '"m2"', '收到 200 后要记新 ETag')
  assert.equal(manifestCache.manifest.count, 4)
  assert.equal(out.manifestReused, false)
})

await check('清单响应没有 ETag ⇒ 不写 ETag，下次也不发 if-none-match', async () => {
  const items = makeItems({ ui: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  server.state.manifestEtag = null
  const manifestCache = {}
  await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, manifestCache })
  assert.equal(manifestCache.etag, null)
  server.resetCalls()
  await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, manifestCache })
  assert.equal(server.manifestCalls()[0].ifNoneMatch, null)
})

await check('坏清单（200 但非 JSON / 校验不过）不覆盖已通过校验的 manifestCache', async () => {
  const items = makeItems({ ui: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  const manifestCache = {}
  await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, manifestCache })
  const good = { etag: manifestCache.etag, manifest: manifestCache.manifest }
  // 构造：服务端清单正文坏了但 ETag 换了 —— 走 200 路径
  const brokenFetch = async (url, init) => {
    if (String(url).endsWith('/catalog.json')) {
      return {
        ok: true, status: 200,
        headers: { get: (n) => (String(n).toLowerCase() === 'etag' ? '"m-bad"' : null) },
        body: { getReader() { let done = false; return { async read() { if (done) return { done: true }; done = true; return { done: false, value: Buffer.from('<html>oops</html>') } }, async cancel() {} } } }
      }
    }
    return server.fetch(url, init)
  }
  const out = await readCatalogFromShards({ fetch: brokenFetch, manifestUrl: `${base}catalog.json`, manifestCache })
  assert.equal(out.ok, false)
  assert.equal(out.kind, 'not-json')
  assert.equal(manifestCache.etag, good.etag, '坏清单不能覆盖已验证的 ETag')
  assert.equal(manifestCache.manifest, good.manifest, '坏清单不能覆盖已验证的清单对象')
})

await check('本地没有清单缓存却收到 304 ⇒ 结构化失败（不把 304 当成功）', async () => {
  const items = makeItems({ ui: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  const manifestCache = {}
  server.state.force304.add('manifest')
  const out = await readCatalogFromShards({ fetch: server.fetch, manifestUrl: `${base}catalog.json`, manifestCache })
  assert.equal(out.ok, false)
  assert.equal(out.kind, 'http-4xx', `实际 kind=${out.kind}`)
  assert.equal(out.raw, undefined)
})

// ────────────────────────────────────────────────────────────────────────────
console.log('\n[3] createCatalogCache：分片缓存 + SWR + 强刷 + ETag')

function shardSource(base) {
  return [{ kind: 'shards', manifestUrl: `${base}catalog.json`, label: 'test-shards', short: 'shards' }]
}

await check('冷启动全量拉取；TTL 内 ensure 走内存缓存（零 HTTP）；refreshing() 平时为 false', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  let clock = 1000
  const cache = createCatalogCache({ now: () => clock, ttlMs: 1000, sources: shardSource(base), fetch: server.fetch })
  assert.equal(cache.refreshing(), false)
  const first = await cache.ensure()
  assert.equal(first.ok, true, first.message ?? '')
  assert.equal(first.cache.count, items.length)
  assert.equal(server.manifestCalls().length, 1)
  assert.equal(server.shardCalls().length, shards.length)
  assert.equal(cache.refreshing(), false)
  server.resetCalls()
  clock += 500
  const second = await cache.ensure()
  assert.equal(second.ok, true)
  assert.equal(second.cached, true)
  assert.equal(second.cache, first.cache, 'TTL 内返回同一份快照对象')
  assert.equal(server.manifestCalls().length + server.shardCalls().length, 0, 'TTL 内不应发任何 HTTP')
})

await check('TTL 到期：ensure 立即返回旧缓存（revalidating:true），后台只发清单（分片全命中）并跳过 normalizeCatalog', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  let clock = 1000
  const cache = createCatalogCache({ now: () => clock, ttlMs: 1000, sources: shardSource(base), fetch: server.fetch })
  const first = await cache.ensure()
  assert.equal(first.ok, true)
  server.resetCalls()
  clock += 1001
  const stale = await cache.ensure()
  assert.equal(stale.ok, true, '有旧缓存时 TTL 到期必须立即可用')
  assert.equal(stale.revalidating, true, '必须标记 revalidating:true')
  assert.equal(stale.staleFallback, undefined, 'SWR 是正常后台再验证，不是失败回退，不带 staleFallback')
  assert.equal(stale.cache, first.cache, '本次返回的是旧快照对象')
  assert.equal(stale.cache.fetchedAtMs, first.cache.fetchedAtMs, '本次返回的旧快照 fetchedAt 未变')
  assert.equal(cache.refreshing(), true, '后台再验证应在飞')
  await settle(cache)
  assert.equal(server.manifestCalls().length, 1, '后台只发一次清单请求')
  assert.equal(server.manifestCalls()[0].ifNoneMatch, '"m1"', '清单条件请求带 ETag')
  assert.equal(server.shardCalls().length, 0, '全部分片 sha256 命中 ⇒ 零分片 HTTP')
  const snap = cache.peek()
  assert.equal(snap.stale, false)
  assert.equal(snap.error, null)
  assert.equal(snap.fetchedAtMs, clock, '后台成功后 fetchedAt 要刷新')
  assert.equal(snap.plugins, first.cache.plugins, '全部分片命中时必须复用旧快照的 plugins 数组（跳过 normalizeCatalog）')
  assert.equal(snap.categories, first.cache.categories)
  assert.equal(cache.refreshing(), false)
  server.resetCalls()
  const again = await cache.ensure()
  assert.equal(again.cached, true, '再验证完成后又回到新鲜缓存')
  assert.equal(server.manifestCalls().length + server.shardCalls().length, 0)
})

await check('后台再验证失败 ⇒ 旧缓存保留并标 stale（error 带出）；冷却期内不再发请求；refresh 同步失败如实报错', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  let clock = 1000
  const cache = createCatalogCache({ now: () => clock, ttlMs: 1000, failureCooldownMs: 30000, sources: shardSource(base), fetch: server.fetch })
  const first = await cache.ensure()
  assert.equal(first.ok, true)
  server.state.failManifest = true
  server.resetCalls()
  clock += 1001
  const stale = await cache.ensure()
  assert.equal(stale.ok, true, '旧缓存仍可用')
  assert.equal(stale.revalidating, true)
  await settle(cache)
  const snap = cache.peek()
  assert.equal(snap.stale, true, '后台失败后要如实标 stale')
  assert.equal(snap.error, 'catalog-unavailable', 'stale 时错误码要如实带出')
  assert.equal(snap.count, items.length, '旧缓存内容不得被换成空目录')
  assert.equal(snap.plugins, first.cache.plugins)
  // 冷却期内：不再自动发请求
  server.resetCalls()
  clock += 100
  const cooled = await cache.ensure()
  assert.equal(cooled.ok, true)
  assert.equal(cooled.staleFallback, true)
  assert.equal(cooled.error, 'catalog-unavailable')
  assert.equal(server.manifestCalls().length + server.shardCalls().length, 0, '冷却期内自动抓取应退避')
  // 显式 refresh：绕过冷却，同步强刷，失败如实报错
  const refreshed = await cache.refresh()
  assert.equal(refreshed.ok, false, '显式刷新失败必须如实报错')
  assert.equal(refreshed.code, 'catalog-unavailable')
  assert.equal(refreshed.status, 502)
  assert.ok(server.manifestCalls().length >= 1, 'refresh 必须真的去请求（绕过冷却）')
  assert.equal(cache.peek().count, items.length, '刷新失败后旧缓存仍在')
  assert.equal(cache.peek().stale, true)
  // 源恢复后 refresh 成功
  server.state.failManifest = false
  server.resetCalls()
  clock += 50
  const ok = await cache.refresh()
  assert.equal(ok.ok, true, ok.message ?? '')
  assert.equal(ok.cache.stale, false)
  assert.equal(ok.cache.error, null)
  assert.equal(ok.cache.fetchedAtMs, clock)
  assert.equal(server.manifestCalls().length, 1)
})

await check('SWR 并发：TTL 到期后 5 个并发 ensure 都立即返回旧缓存，后台只抓一次（in-flight 复用）', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  let clock = 1000
  const cache = createCatalogCache({ now: () => clock, ttlMs: 1000, sources: shardSource(base), fetch: server.fetch })
  const first = await cache.ensure()
  server.resetCalls()
  server.state.delayMs = 15
  clock += 1001
  const results = await Promise.all(Array.from({ length: 5 }, () => cache.ensure()))
  for (const r of results) {
    assert.equal(r.ok, true)
    assert.equal(r.revalidating, true)
    assert.equal(r.cache, first.cache)
  }
  assert.equal(cache.refreshing(), true)
  await settle(cache, 3000)
  assert.equal(server.manifestCalls().length, 1, '并发 SWR 只能触发一次后台抓取')
  assert.equal(server.shardCalls().length, 0)
  assert.equal(cache.peek().fetchedAtMs, clock)
})

await check('refresh() 在 TTL 内仍同步强刷：发请求、等待到底、换成新快照', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  let clock = 1000
  const cache = createCatalogCache({ now: () => clock, ttlMs: 600000, sources: shardSource(base), fetch: server.fetch })
  const first = await cache.ensure()
  server.resetCalls()
  clock += 10
  const refreshed = await cache.refresh()
  assert.equal(refreshed.ok, true, refreshed.message ?? '')
  assert.equal(refreshed.cached, undefined, 'refresh 不是缓存命中返回')
  assert.equal(server.manifestCalls().length, 1, 'refresh 即使在 TTL 内也必须真的发请求')
  assert.equal(refreshed.cache.fetchedAtMs, clock, 'fetchedAt 要刷新')
  assert.notEqual(refreshed.cache, first.cache, '强刷后应是新快照对象')
  assert.equal(refreshed.cache.plugins, first.cache.plugins, '分片全命中时 plugins 数组仍复用（跳过 normalize）')
  assert.equal(cache.refreshing(), false, '同步 refresh 返回时已不在飞')
})

await check('invalidate() 清空分片缓存 / 清单 ETag / 快照：下次 ensure 全量重拉且不带 if-none-match', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  let clock = 1000
  const cache = createCatalogCache({ now: () => clock, ttlMs: 600000, sources: shardSource(base), fetch: server.fetch })
  await cache.ensure()
  cache.invalidate()
  assert.equal(cache.peek(), null)
  server.resetCalls()
  const out = await cache.ensure()
  assert.equal(out.ok, true, out.message ?? '')
  assert.equal(out.cached, undefined)
  assert.equal(server.manifestCalls().length, 1)
  assert.equal(server.manifestCalls()[0].ifNoneMatch, null, 'invalidate 后不得再带旧清单 ETag')
  assert.equal(server.shardCalls().length, shards.length, 'invalidate 后必须全量重拉分片')
  assert.ok(server.shardCalls().every((c) => c.ifNoneMatch === null), '分片也不该带旧 ETag')
})

await check('后台再验证进行中 invalidate()：旧结果作废，不得把旧目录写回刚清空的缓存', async () => {
  const items = makeItems({ ui: 3, tools: 2 })
  const { shards, manifest } = buildFixture(items)
  const base = 'https://cdn.example/catalog/'
  const server = makeServer(manifest, shards, base)
  let clock = 1000
  const cache = createCatalogCache({ now: () => clock, ttlMs: 1000, sources: shardSource(base), fetch: server.fetch })
  const first = await cache.ensure()
  assert.equal(first.ok, true)
  server.state.delayMs = 20
  clock += 1001
  const stale = await cache.ensure()
  assert.equal(stale.revalidating, true)
  assert.equal(cache.refreshing(), true)
  cache.invalidate()
  assert.equal(cache.peek(), null)
  await settle(cache, 3000)
  assert.equal(cache.peek(), null, '被 invalidate 打断的后台结果不得回写缓存')
  server.state.delayMs = 0
  server.resetCalls()
  const fresh = await cache.ensure()
  assert.equal(fresh.ok, true, fresh.message ?? '')
  assert.equal(fresh.revalidating, undefined, 'invalidate 之后必须走冷启动同步抓取')
  assert.equal(fresh.cache.count, items.length)
  assert.equal(server.shardCalls().length, shards.length, 'invalidate 后分片缓存已清空，必须全量重拉')
})

// ── 单体 URL 源（plugins.json 或任意 index.json）的 ETag ──
function makeUrlServer(initial) {
  const state = { body: initial.body, etag: initial.etag, fail: false, calls: [], bodyReads: 0 }
  async function fetchImpl(url, init = {}) {
    const headers = init.headers ?? {}
    state.calls.push({ url: String(url), ifNoneMatch: headers['if-none-match'] ?? null })
    const resHeaders = { get: (n) => (String(n).toLowerCase() === 'etag' ? state.etag : null) }
    if (state.fail) return { ok: false, status: 500, headers: resHeaders, body: null }
    if (headers['if-none-match'] && state.etag !== null && headers['if-none-match'] === state.etag) {
      return { ok: false, status: 304, headers: resHeaders, body: null }
    }
    const bytes = Buffer.from(state.body, 'utf8')
    return {
      ok: true, status: 200, headers: resHeaders,
      body: { getReader() { let sent = false; return { async read() { if (sent) return { done: true }; sent = true; state.bodyReads += 1; return { done: false, value: bytes } }, async cancel() {} } } }
    }
  }
  return {
    fetch: fetchImpl,
    state,
    resetCalls() { state.calls.length = 0; state.bodyReads = 0 }
  }
}

function payload(items) {
  return JSON.stringify({
    url: 'https://example.test/plugins.json',
    updated: '2026-11-11',
    count: items.length,
    plugins: items,
    categories: { ui: { zh: 'UI', en: 'UI' } }
  })
}

await check('单体 URL 源：带 ETag 条件请求，304 复用 raw 并刷新 fetchedAt（不重读正文）', async () => {
  const items = makeItems({ ui: 2, tools: 1 })
  const url = 'https://example.test/plugins.json'
  const server = makeUrlServer({ body: payload(items), etag: '"u1"' })
  let clock = 1000
  const cache = createCatalogCache({ now: () => clock, ttlMs: 1000, sources: [{ kind: 'url', url, timeoutMs: 5000, label: url, short: 'u' }], fetch: server.fetch })
  const first = await cache.ensure()
  assert.equal(first.ok, true, first.message ?? '')
  assert.equal(first.cache.count, items.length)
  assert.equal(server.state.calls[0].ifNoneMatch, null, '首次没有 ETag')
  server.resetCalls()
  clock += 1001
  const stale = await cache.ensure()
  assert.equal(stale.ok, true)
  assert.equal(stale.revalidating, true)
  assert.equal(stale.cache, first.cache)
  await settle(cache)
  assert.equal(server.state.calls.length, 1)
  assert.equal(server.state.calls[0].ifNoneMatch, '"u1"', '后台再验证要带 if-none-match')
  assert.equal(server.state.bodyReads, 0, '304 不应读取正文')
  const snap = cache.peek()
  assert.equal(snap.stale, false)
  assert.equal(snap.fetchedAtMs, clock, '304 后 fetchedAt 要刷新')
  assert.equal(snap.count, items.length, '304 复用上次 raw 的规范化结果')
  assert.equal(snap.plugins, first.cache.plugins, '304 时复用 raw ⇒ 内容相同（可复用快照）')
})

await check('单体 URL 源：服务端 200 新 ETag + 新内容 ⇒ 换新快照；refresh 收到 304 仍成功并刷新 fetchedAt', async () => {
  const items = makeItems({ ui: 2, tools: 1 })
  const url = 'https://example.test/plugins.json'
  const server = makeUrlServer({ body: payload(items), etag: '"u1"' })
  let clock = 1000
  const cache = createCatalogCache({ now: () => clock, ttlMs: 600000, sources: [{ kind: 'url', url, timeoutMs: 5000, label: url, short: 'u' }], fetch: server.fetch })
  await cache.ensure()
  // 1) refresh 收到 304：成功且 fetchedAt 刷新
  server.resetCalls()
  clock += 10
  const notModified = await cache.refresh()
  assert.equal(notModified.ok, true, notModified.message ?? '')
  assert.equal(notModified.cache.fetchedAtMs, clock, 'refresh 304 也要刷新 fetchedAt')
  assert.equal(notModified.cache.count, items.length)
  assert.equal(server.state.calls[0].ifNoneMatch, '"u1"')
  // 2) 内容变了：新 ETag + 200
  const nextItems = makeItems({ ui: 2, tools: 1, fun: 2 })
  server.state.body = payload(nextItems)
  server.state.etag = '"u2"'
  server.resetCalls()
  clock += 10
  const refreshed = await cache.refresh()
  assert.equal(refreshed.ok, true, refreshed.message ?? '')
  assert.equal(server.state.calls[0].ifNoneMatch, '"u1"', '本次仍带旧 ETag')
  assert.equal(refreshed.cache.count, nextItems.length, '200 新内容要换新快照')
  assert.equal(refreshed.cache.fetchedAtMs, clock)
  // 3) 再 refresh：带新 ETag 收到 304
  server.resetCalls()
  clock += 10
  const again = await cache.refresh()
  assert.equal(again.ok, true)
  assert.equal(server.state.calls[0].ifNoneMatch, '"u2"', '新 ETag 要被记住')
  assert.equal(again.cache.fetchedAtMs, clock)
  assert.equal(again.cache.count, nextItems.length)
})

await check('单体 URL 源 SWR 后台失败 ⇒ 旧缓存保留并标 stale；refresh 失败如实报错', async () => {
  const items = makeItems({ ui: 2, tools: 1 })
  const url = 'https://example.test/plugins.json'
  const server = makeUrlServer({ body: payload(items), etag: '"u1"' })
  let clock = 1000
  const cache = createCatalogCache({ now: () => clock, ttlMs: 1000, failureCooldownMs: 30000, sources: [{ kind: 'url', url, timeoutMs: 5000, label: url, short: 'u' }], fetch: server.fetch })
  const first = await cache.ensure()
  assert.equal(first.ok, true)
  server.state.fail = true
  server.resetCalls()
  clock += 1001
  const stale = await cache.ensure()
  assert.equal(stale.ok, true)
  assert.equal(stale.revalidating, true)
  await settle(cache)
  assert.equal(cache.peek().stale, true)
  assert.equal(cache.peek().error, 'catalog-unavailable')
  assert.equal(cache.peek().count, items.length)
  assert.equal(cache.peek().plugins, first.cache.plugins)
  const refreshed = await cache.refresh()
  assert.equal(refreshed.ok, false)
  assert.equal(refreshed.code, 'catalog-unavailable')
  assert.equal(refreshed.status, 502)
})

console.log('')
if (failures.length > 0) {
  console.log(`OPT-2 分片缓存回归：${passed}/${passed + failures.length} 通过，失败：${failures.map((f) => f.name).join('；')}`)
  process.exit(1)
}
console.log(`OPT-2 分片缓存回归：${passed}/${passed} 全通过`)
