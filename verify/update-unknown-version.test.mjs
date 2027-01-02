/**
 * 目录未收录的 registry 插件「暂时无法确认版本」误报回归测试。
 * 场景（真实用户桌面 profile）：dsh-prime-memory@0.40.0 从 npm registry 安装（宿主 update='registry'），
 * 但未被收录进社区目录 plugins.json → 目录 join 得到 latest=null，被旧逻辑计入 unknown=1，
 * 界面只显示「有 1 个插件暂时无法确认版本」而不告诉用户是谁，且明明 npm 上 0.40.0 就是最新版。
 */
import { withTestProfile } from './lib/test-profile.mjs'
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { pathToFileURL } from 'node:url'
import { resolve, join } from 'node:path'
import { listenLocal } from './lib/listen-local.mjs'

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log('  ✓ ' + name) }
  catch (e) { failures.push({ name, message: e.stack || e.message }); console.log('  ✗ ' + name + '\n      ' + e.message) }
}
const tick = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)) }

async function bootScenario({ bundles, listVersions, plugins }) {
  const fixture = http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify({ count: plugins.length, plugins })) })
  await listenLocal(fixture)
  process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:' + fixture.address().port + '/plugins.json'
  let route = null
  const manager = {
    async listBundles() { return bundles },
    async installBundle() { return { application: 'applied' } },
    async updateBundle() { return { result: { application: 'applied' } } }
  }
  if (listVersions) manager.listVersions = listVersions
  const ctx = {
    get(n) { if (n === 'webServer') return { register(r) { route = r; return () => {} } }; if (n === 'pluginManager') return manager; return undefined },
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} }, on() { return () => {} }
  }
  const mod = await import(pathToFileURL(resolve('plugin-market/lib/index.js')).href + '?unk=' + Math.random())
  mod.apply(withTestProfile(ctx))
  const srv = http.createServer((q, s) => { void route.handler(q, s, { principal: { kind: 'owner' } }) })
  await listenLocal(srv)
  const base = 'http://127.0.0.1:' + srv.address().port
  return {
    base,
    get: async (p) => { const r = await fetch(base + '/plugin-market/' + p); return r.json() },
    close: async () => { srv.closeAllConnections?.(); fixture.closeAllConnections?.(); await new Promise((r) => srv.close(() => r())); await new Promise((r) => fixture.close(() => r())) }
  }
}

const baseBundles = [
  { name: 'dsh-prime-memory', version: '0.40.0', installed: true, enabled: true, availability: 'profile', official: false, update: 'registry', source: 'dsh-prime-memory@0.40.0' },
  { name: 'dsh-mobile', version: '0.9.25', installed: true, enabled: true, availability: 'profile', official: false, update: 'registry', source: 'dsh-mobile@0.9.25' }
]
const plugins = [{ name: 'dsh-mobile', owner: 'o', npm: 'dsh-mobile', version: '0.9.25' }]

await check('目录未收录但 listVersions 证实已是最新版 → 不计入 unknown，latest 显示已装版本且不误报更新', async () => {
  const s = await bootScenario({
    bundles: baseBundles, plugins,
    listVersions: async (name) => name === 'dsh-prime-memory' ? { status: 'listed', installed: '0.40.0', registry: null, attempts: [], versions: [], omitted: 0 } : { status: 'listed', installed: '0.9.25', registry: null, attempts: [], versions: [], omitted: 0 }
  })
  try {
    await s.get('installed')
    await tick(20)
    const inst = await s.get('installed')
    assert.equal(inst.catalog.unknown, 0, 'dsh-prime-memory 已在 npm 证实最新，不应计入 unknown')
    const pm = inst.bundles.find((b) => b.name === 'dsh-prime-memory')
    assert.equal(pm.updateSnoozed, false)
    assert.equal(pm.latest, '0.40.0')
    assert.equal(pm.updateAvailable, false)
  } finally { process.exit.bind(process) } // keep server cleanup via helper
})

await check('listVersions 返回更新版本 → latest 取最新版本并显示可更新', async () => {
  const s = await bootScenario({
    bundles: baseBundles.map((b) => ({ ...b })), plugins,
    listVersions: async (name) => ({ status: 'listed', installed: '0.40.0', registry: null, attempts: [], versions: [{ version: '0.41.0', tags: ['latest'], prerelease: false, bundle: true }], omitted: 0 })
  })
  const inst = await s.get('installed')
  await tick(20)
  const inst2 = await s.get('installed')
  const pm = inst2.bundles.find((b) => b.name === 'dsh-prime-memory')
  assert.equal(inst2.catalog.unknown, 0, 'registry 已确认版本就不再是「无法确认版本」')
  assert.equal(pm.latest, '0.41.0')
  // 目录未收录的包不能让更新按钮走市场 /install（必然 400 not-in-catalog）；明确标记并引导官方页
  assert.equal(pm.updateAvailable, false)
  assert.equal(pm.latestSource, 'registry')
  await s.close()
})

await check('listVersions 查询失败（断网/registry 拒绝）→ 仍如实计入 unknown，但 /installed 与前端文案必须点名具体包', async () => {
  const s = await bootScenario({
    bundles: baseBundles.map((b) => ({ ...b })), plugins,
    listVersions: async () => ({ status: 'refused', problem: 'network', reason: 'timeout', attempts: [] })
  })
  const inst = await s.get('installed')
  assert.equal(inst.catalog.unknown, 1)
  const src = readFileSync(new URL('../plugin-market/ui-market/lib/client.js', import.meta.url), 'utf8')
  const grab = (sig) => {
    const start = src.indexOf(sig)
    const indent = src.slice(src.lastIndexOf('\n', start) + 1, start)
    const end = src.indexOf('\n' + indent + '}', start)
    return src.slice(start, end + indent.length + 2)
  }
  const checkFn = grab('function updateCheck(')
  const t = (k, vars) => k + (vars ? JSON.stringify(vars) : '')
  const fn = runInNewContext(checkFn + '\nupdateCheck', { t })
  const res = fn(inst)
  assert.match(res.text, /updates\.unknown/, '仍应给出提示')
  // 包名必须在消息里或通过 unknownNames 传出的 vars 中出现
  assert.match(JSON.stringify(res), /dsh-prime-memory/, '提示里必须能看到具体是哪个插件，而不是只有一个数字')
  await s.close()
})

if (failures.length > 0) { console.log('unknown 版本回归：' + passed + '/' + (passed + failures.length) + ' 通过'); process.exit(1) }
console.log('unknown 版本回归：' + passed + '/' + passed + ' 全通过')
process.exit(0)
