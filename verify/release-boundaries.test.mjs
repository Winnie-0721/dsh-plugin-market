/**
 * 2.0.0 发版前最后两处边界与包体契约回归：
 *  - prune 拦截 catalog revalidating:true（SWR 后台再验证中的旧缓存不得用来判定规则失效）。
 *  - tarball 预构建包安全降级：目录携带 tarball 时不允许直接安装，卡片保留作者/外链入口。
 *  - npm 包体无重复 UI：files 不重复打包 ui-market 源码目录，bundleDependencies 内嵌唯一副本。
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { listenLocal } from './lib/listen-local.mjs'
import { createSnoozeStore } from '../plugin-market/lib/update-snooze.js'
import { CACHE_TTL_MS } from '../plugin-market/lib/catalog.js'

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log('  ✓ ' + name) }
  catch (e) { failures.push({ name, message: e.stack || e.message }); console.log('  ✗ ' + name + '\n      ' + e.message) }
}

console.log('\n[边界收口] prune revalidating 拦截与 tarball 安全降级')

async function bootPruneHostWithSwr({ dir, plugins, bundles }) {
  const realNow = Date.now
  let fakeNow = realNow()
  let slowNext = false
  let fetchCount = 0
  let releaseSlow = null
  const catServer = http.createServer((req, res) => {
    fetchCount += 1
    if (slowNext) {
      releaseSlow = () => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ count: plugins.length, plugins }))
      }
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ count: plugins.length, plugins }))
  })
  await listenLocal(catServer)
  process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:' + catServer.address().port + '/plugins.json'
  Date.now = () => fakeNow
  let route = null
  const manager = { async listBundles() { return bundles }, async listPlugins() { return [] }, async installBundle() { return { application: "applied" } }, async updateBundle() { return { result: { application: "applied" } } } }
  const ctx = {
    profileContext: { dir, name: 'swr-test' },
    get(name) {
      if (name === 'webServer') return { register(r) { route = r.handler; return () => { route = null } } }
      if (name === 'pluginManager') return manager
      if (name === 'profileContext') return { dir, name: 'swr-test' }
      return undefined
    },
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    on() { return () => {} }
  }
  const mod = await import(pathToFileURL(join(process.cwd(), 'plugin-market', 'lib', 'index.js')).href + '?swr=' + Math.random())
  mod.apply(ctx)
  const srv = http.createServer((req, res) => { void route(req, res, { principal: { kind: 'owner' } }) })
  await listenLocal(srv)
  const port = srv.address().port
  const post = (p, body) => new Promise((resolve, reject) => {
    const payload = JSON.stringify(body)
    const req = http.request({ host: '127.0.0.1', port, path: '/plugin-market/' + p, method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:' + port, 'content-length': Buffer.byteLength(payload) } }, (res) => {
      const ch = []; res.on('data', c => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(ch).toString('utf8')) }))
    })
    req.on('error', reject); req.end(payload)
  })
  const get = (p) => new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/plugin-market/' + p }, (res) => {
      const ch = []; res.on('data', c => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(ch).toString('utf8')) }))
    })
    req.on('error', reject)
  })
  return {
    post, get, fetchCount: () => fetchCount,
    advancePastTtlAndHangCatalog() { fakeNow += CACHE_TTL_MS + 60 * 1000; slowNext = true },
    finishSlowFetch() { if (releaseSlow) releaseSlow(); slowNext = false },
    async close() { Date.now = realNow; srv.close(); catServer.closeAllConnections?.(); catServer.close() }
  }
}

await check('prune：目录返回 revalidating:true（SWR 后台更新旧缓存）时预览与确认均拒绝且不删规则', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-prune-swr-'))
  const plugins = [{ name: 'other', owner: 'o', npm: 'other', version: '1.0.0', url: 'https://github.com/o/other' }]
  // 已装 demo 在旧缓存目录里存在；后台再验证期间旧缓存不能拿来误判 demo 规则失效
  const pluginsOld = [{ name: 'demo', owner: 'o', npm: 'demo', version: '2.0.0', url: 'https://github.com/o/demo' }, ...plugins]
  const bundles = [{ name: 'demo', version: '0.9.0', installed: true, enabled: true, official: false, update: 'registry', source: 'demo@^0.9.0' }]
  let h
  try {
    const store = createSnoozeStore({ profileDir: dir })
    await store.update({ add: [{ packageIdentity: 'npm:demo', targetVersion: '2.0.0' }] })
    // 构造「预览时规则有效，随后目录旧缓存更新中」的真实场景
    const hInit = await bootPruneHostWithSwr({ dir, plugins: pluginsOld, bundles })
    h = hInit
    const okPrev = await hInit.post('update-snooze', { action: 'prune', confirm: false })
    assert.equal(okPrev.status, 200, JSON.stringify(okPrev.json))
    assert.deepEqual(okPrev.json.staleKeys, [])
    // 触发 TTL 过期进入 SWR（后台请求挂起，ensure 立即返回旧缓存 + revalidating:true）
    h.advancePastTtlAndHangCatalog()
    const prevDuring = await h.post('update-snooze', { action: 'prune', confirm: false })
    assert.equal(prevDuring.status, 502, 'SWR revalidating 期间预览必须拒绝：' + JSON.stringify(prevDuring))
    assert.match(JSON.stringify(prevDuring.json), /后台更新|正在更新|revalidat/)
    const confDuring = await h.post('update-snooze', { action: 'prune', confirm: true, staleKeys: ['npm:demo@2.0.0'] })
    assert.equal(confDuring.status, 502, 'SWR revalidating 期间确认清理必须拒绝：' + JSON.stringify(confDuring))
    assert.equal((await store.read()).items.length, 1, 'revalidating 期间不得删除任何暂缓规则')
  } finally {
    if (h) { h.finishSlowFetch(); await new Promise(r => setTimeout(r, 100)); await h.close() }
    rmSync(dir, { recursive: true, force: true })
  }
})

await check('tarball 安全降级：纯 tarball 条目不可直装（接口 400），卡片不开放安装按钮，详情保留 tarball 链接', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-tarball-safe-'))
  const tbUrl = 'https://dl.example.com/prebuilt-1.0.0.tgz'
  const plugins = [{ name: 'prebuilt', version: '1.0.0', spec: tbUrl, tarball: tbUrl }]
  const h = await bootPruneHostWithSwr({ dir, plugins, bundles: [] })
  try {
    await h.get('catalog?page=1&pageSize=20')
    const inst = await h.post('install', { name: 'prebuilt' })
    assert.equal(inst.status, 400, JSON.stringify(inst))
    const cat = await h.get('catalog?page=1&pageSize=20')
    const item = (cat.json.items || cat.json.plugins || []).find(x => x.name === 'prebuilt')
    assert.ok(item && item.installable === false && item.spec === null && item.tarball === tbUrl, JSON.stringify(item))
    const clientSrc = readFileSync('plugin-market/ui-market/lib/client.js', 'utf8')
    assert.ok(clientSrc.includes('item.sourceKind === "tarball"') && clientSrc.includes('item.installable === false'), '详情页对 tarball 来源关闭安装入口')
    assert.ok(clientSrc.includes('t("detail.tarball")') && clientSrc.includes('href: item.tarball'), '详情页提供 tarball 作者链接')
  } finally { await h.close(); rmSync(dir, { recursive: true, force: true }) }
})

await check('包体预算：files 不重复收录 ui-market 源码目录（仅经 bundleDependencies 分发内嵌副本）', () => {
  const rootPkg = JSON.parse(readFileSync('plugin-market/package.json', 'utf8'))
  assert.ok(!rootPkg.files.includes('ui-market'), 'package.json files 不应再包含 ui-market，否则 client.js 在 tarball 里重复打包两份')
  assert.ok(Array.isArray(rootPkg.bundleDependencies) && rootPkg.bundleDependencies.includes('dsh-market-ui'))
  assert.ok(readFileSync('plugin-market/scripts/prepare-bundled-ui.mjs', 'utf8').includes("'ui-market'"), 'prepack 仍从源码目录 ui-market 暂存内嵌依赖')
})

console.log('\n边界收口回归：' + passed + '/' + (passed + failures.length) + ' 通过')
if (failures.length) process.exit(1)