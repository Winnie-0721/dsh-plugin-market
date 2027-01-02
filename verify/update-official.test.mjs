/**
 * 更新走官方 updateBundle 的**行为**回归（门禁执行）。
 *
 * 与 update-path.test.mjs（源码形状断言）不同：这里真的用假 ctx + 假 pluginManager
 * 启一个 /plugin-market/install 路由，发真实 HTTP 请求，观察 manager 实际被调用了哪个方法、
 * 参数是什么、返回体长什么样。旧宿主（没有 updateBundle）时验证降级到 installBundle。
 *
 * 用法：node verify/update-official.test.mjs
 */
import { withTestProfile } from './lib/test-profile.mjs'
import { listenLocal } from './lib/listen-local.mjs'
import assert from 'node:assert/strict'
import http from 'node:http'
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const entry = pathToFileURL(join(here, '..', 'plugin-market', 'lib', 'index.js')).href

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log(`  ✓ ${name}`) }
  catch (error) { failures.push({ name, message: error.message }); console.log(`  ✗ ${name}\n      ${error.message}`) }
}

const BUNDLE = { name: 'demo-plugin', update: 'registry', version: '1.0.0', installed: true, enabled: true, availability: 'profile', official: false, source: 'demo-plugin@^1.0.0' }

/** 启一个带本地目录源 + 假 manager 的真实 HTTP 服务。 */
async function serve(manager) {
  const route = { handler: null }
  const catalogServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ count: 1, plugins: [{ id: 'o/demo', name: 'demo-plugin', owner: 'o', npm: 'demo-plugin', version: '2.0.0', description: 'demo' }] }))
  })
  await listenLocal(catalogServer)
  process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:' + catalogServer.address().port + '/plugins.json'
  const ctx = {
    get(name) {
      if (name === 'webServer') return { register(r) { route.handler = r.handler; return () => { route.handler = null } } }
      if (name === 'pluginManager') return manager
      return undefined
    },
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    on() { return () => {} }
  }
  const mod = await import(entry + '?probe=' + Math.random())
  mod.apply(withTestProfile(ctx))
  const server = http.createServer((req, res) => { void route.handler(req, res, { principal: { kind: 'owner' } }) })
  await listenLocal(server)
  return { port: server.address().port, close: () => { server.close(); catalogServer.close() } }
}

async function postInstall(port, body) {
  const payload = JSON.stringify(body)
  return await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, path: '/plugin-market/install', method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:' + port, 'content-length': Buffer.byteLength(payload) }
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }))
    })
    req.on('error', reject)
    req.end(payload)
  })
}

console.log('\n[1] 新宿主：更新走 updateBundle，不再碰 installBundle')
await check('kind=update + npm/version 时调用 manager.updateBundle(name, version)', async () => {
  const calls = { update: [], install: [] }
  const manager = {
    async listBundles() { return [BUNDLE] },
    async updateBundle(name, version, options) { calls.update.push({ name, version, options }); return { from: '1.0.0', to: version, step: 'install', result: { application: 'restart-required', changed: true, stage: 'install', target: name } } },
    async installBundle(spec, options) { calls.install.push({ spec, options }); return { application: 'applied', changed: true } }
  }
  const s = await serve(manager)
  try {
    const answer = await postInstall(s.port, { name: 'demo-plugin', spec: 'demo-plugin', kind: 'update' })
    assert.equal(answer.status, 200)
    assert.equal(calls.update.length, 1, '必须调用官方 updateBundle 一次')
    assert.equal(calls.install.length, 0, '不得再走 installBundle（tarball 改写）')
    assert.equal(calls.update[0].name, 'demo-plugin')
    assert.equal(calls.update[0].version, '2.0.0', '版本取自目录条目')
    assert.equal(answer.json.application, 'restart-required')
  } finally { s.close() }
})

await check('首次安装（kind=install）仍然调用 installBundle，不调用 updateBundle', async () => {
  const calls = { update: [], install: [] }
  const manager = {
    async listBundles() { return [] },
    async updateBundle(name, version) { calls.update.push({ name, version }); return {} },
    async installBundle(spec, options) { calls.install.push({ spec, options }); return { application: 'applied', changed: true } }
  }
  const s = await serve(manager)
  try {
    await postInstall(s.port, { name: 'demo-plugin', spec: 'demo-plugin' })
    assert.equal(calls.update.length, 0, '安装不得走 updateBundle')
    assert.equal(calls.install.length, 1)
    assert.equal(calls.install[0].spec.startsWith('http'), false, 'spec 不被改写成 tarball URL')
    assert.equal(calls.install[0].spec, 'demo-plugin@2.0.0', 'spec 保持 name@version 形态')
  } finally { s.close() }
})

console.log('\n[2] 旧宿主：没有 updateBundle 时拒绝更新，不降级 installBundle / 不卸载重装绕过（MARKET-UPDATE-01）')
await check('manager 无 updateBundle 时更新被拒绝且不调用 installBundle', async () => {
  const calls = { install: [], remove: [] }
  const manager = {
    async listBundles() { return [BUNDLE] },
    async installBundle(spec, options) { calls.install.push({ spec, options }); return { application: 'applied', changed: true } },
    async removeBundle(name) { calls.remove.push(name); return { application: 'applied' } }
  }
  const s = await serve(manager)
  try {
    const answer = await postInstall(s.port, { name: 'demo-plugin', spec: 'demo-plugin', kind: 'update' })
    assert.equal(calls.install.length, 0, '不得降级 installBundle 绕过预检')
    assert.equal(calls.remove.length, 0, '不得卸载再安装')
    assert.equal(answer.json.application, 'failed')
  } finally { s.close() }
})

console.log('')
if (failures.length > 0) {
  console.log(`官方 updateBundle 行为：${passed}/${passed + failures.length} 通过，${failures.length} 失败`)
  process.exit(1)
}
console.log(`官方 updateBundle 行为：${passed}/${passed} 通过`)
