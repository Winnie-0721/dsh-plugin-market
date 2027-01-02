/** MARKET-INDEX-01：format:1 适配器转换纪律 + tarball 预构建包安全门禁回归 */
import { withTestProfile } from './lib/test-profile.mjs'
import assert from 'node:assert/strict'
import http from 'node:http'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { listenLocal } from './lib/listen-local.mjs'
import { toFormat1Plugin, buildFormat1Index } from '../scripts/lib/format1-index.mjs'

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log('  ✓ ' + name) }
  catch (e) { failures.push({ name, message: e.stack || e.message }); console.log('  ✗ ' + name + '\n      ' + e.message) }
}

const TS = 1794000000

await check('无真实发布时间的 npm 条目不补造日期（即使给了 added 日期也拒绝）', () => {
  const r = toFormat1Plugin({ npm: 'demo-pkg', version: '1.0.0', added: '2026-01-01', description: { en: 'd' } }, {})
  assert.equal(r.ok, false)
  assert.equal(r.skip, 'missing-publish-timestamp')
})

await check('精确 npm 版本 + 真实时间戳 → 生成合规 npm source；兼容声明不虚构', () => {
  const r = toFormat1Plugin({ npm: 'Demo-Pkg', version: 'v1.2.3', publishTimestamp: TS, description: { en: 'A', zh: '甲' } }, {})
  assert.equal(r.ok, true)
  assert.equal(r.entry.name, 'demo-pkg')
  assert.deepEqual(r.entry.versions[0].source, { type: 'npm' })
  assert.equal(r.entry.versions[0].version, '1.2.3')
  assert.equal(r.entry.versions[0].publishTimestamp, TS)
  assert.deepEqual(r.entry.versions[0].engines, {})
  assert.equal(r.entry.description.en, 'A')
  assert.equal(r.entry.description.zh, '甲')
})

await check('Git 分支/tag 可变引用无完整 commit → 跳过；有完整 commit + 子目录 → 生成 git source（url 不带 #/?/.git）', () => {
  const branch = toFormat1Plugin({ url: 'https://github.com/o/repo#main', packageName: 'my-pkg', version: '1.0.0', publishTimestamp: TS }, { preferGit: true })
  assert.equal(branch.ok, false)
  const sha = 'a'.repeat(40)
  const pinned = toFormat1Plugin({ url: 'https://github.com/o/repo/tree/main/packages/sub#' + sha, version: '1.0.0', commit: sha, publishTimestamp: TS, packageName: 'sub-pkg' }, { preferGit: true })
  assert.equal(pinned.ok, true, JSON.stringify(pinned))
  assert.deepEqual(pinned.entry.versions[0].source, { type: 'git', url: 'https://github.com/o/repo', commit: sha, path: 'packages/sub' })
})

await check('批量生成：metadata.categories 只声明转换用到的分类，避免未声明引用报错；同名条目合并版本', () => {
  const { document: doc, stats } = buildFormat1Index([
    { npm: 'a-pkg', version: '1.0.0', publishTimestamp: TS, category: 'tools' },
    { npm: 'a-pkg', version: '1.0.1', publishTimestamp: TS + 100, category: 'tools' }
  ], { categories: { tools: { title: { en: 'Tools' } } }, publishTimes: { 'npm:a-pkg@1.0.0': TS, 'npm:a-pkg@1.0.1': TS + 100 } })
  assert.equal(doc.plugins.length, 1)
  assert.equal(doc.plugins[0].versions.length, 2)
  assert.equal(stats.convertedPlugins, 1)
  assert.ok(Object.hasOwn(doc.metadata.categories, 'tools'))
})

await check('100 个真实目录核验样本通过官方 parseMarketIndex validator（若本机隔离包存在）', async () => {
  const pkgDirFile = join(tmpdir(), 'catalog-src-dir.txt')
  const validator = join(tmpdir(), 'dsh-gate-versions', '0.4.1-alpha.1', 'node_modules', '@deepseek-ai', 'dsh-plugin-market-index', 'lib', 'types', 'index.js')
  const sampleFile = join(tmpdir(), 'format1-sample-100.json')
  if (!existsSync(validator) || !existsSync(sampleFile) || !existsSync(pkgDirFile)) {
    console.log('      （隔离官方 validator 不在本机，跳过实包校验——CI/离线合成结构校验仍覆盖）')
    return
  }
  const { parseMarketIndex } = await import(pathToFileURL(validator).href)
  const doc = JSON.parse(readFileSync(sampleFile, 'utf8'))
  const parsed = parseMarketIndex(doc, 'https://awesome-dsh-plugin.com/index.json')
  assert.ok(parsed.plugins.length >= 100, '样本应有 100 个插件')
})

await check('tarball 预构建包 URL 经市场 /install 提交被明确拒绝（不调用 installBundle）', async () => {
  let installCalls = 0
  let route = null
  const tarUrl = 'https://example.com/pkg-1.0.0.tgz'
  const catSrv = http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify({ count: 1, plugins: [{ name: 't', owner: 'o', version: '1.0.0', url: tarUrl }] })) })
  await listenLocal(catSrv)
  process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:' + catSrv.address().port + '/plugins.json'
  const ctx = {
    get(n) {
      if (n === 'webServer') return { register(r) { route = r; return () => {} } }
      if (n === 'pluginManager') return { async listBundles() { return [] }, async installBundle() { installCalls += 1; return { application: 'applied' } } }
      return undefined
    },
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} }, on() { return () => {} }
  }
  const mod = await import(pathToFileURL(join(process.cwd(), 'plugin-market/lib/index.js')).href + '?idx=' + Math.random())
  mod.apply(withTestProfile(ctx))
  const srv = http.createServer((q, s) => { void route.handler(q, s, { principal: { kind: 'owner' } }) })
  await listenLocal(srv)
  const base = 'http://127.0.0.1:' + srv.address().port
  try {
    const r = await fetch(base + '/plugin-market/install', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ name: 'o/t', spec: tarUrl }) })
    assert.equal(r.status, 400)
    assert.equal(installCalls, 0)
  } finally { srv.closeAllConnections?.(); catSrv.closeAllConnections?.(); srv.close(); catSrv.close() }
})

console.log('')
if (failures.length > 0) { console.log('MARKET-INDEX-01 离线回归：' + passed + '/' + (passed + failures.length) + ' 通过'); process.exit(1) }
console.log('MARKET-INDEX-01 离线回归：' + passed + '/' + passed + ' 全通过')