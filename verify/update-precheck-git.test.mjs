/**
 * N6 预检错误文案、git pinned 更新与 OPT-3 合并轮询的行为回归（门禁执行）。
 */
import { withTestProfile } from './lib/test-profile.mjs'
import { listenLocal } from './lib/listen-local.mjs'
import assert from 'node:assert/strict'
import http from 'node:http'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const entry = pathToFileURL(join(here, '..', 'plugin-market', 'lib', 'index.js')).href
const clientSource = readFileSync(join(here, '..', 'plugin-market', 'ui-market', 'lib', 'client.js'), 'utf8')

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log(`  ✓ ${name}`) }
  catch (error) { failures.push({ name, message: error.message }); console.log(`  ✗ ${name}\n      ${error.message}`) }
}

const BUNDLE = { name: 'demo-plugin', update: 'registry', version: '1.0.0', installed: true, enabled: true, availability: 'profile', official: false, source: 'demo-plugin@^1.0.0' }

async function serve(manager, catalogExtra = {}) {
  const route = { handler: null }
  const catalogServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ count: 1, plugins: [{ id: 'o/demo', name: 'demo-plugin', owner: 'o', npm: 'demo-plugin', url: 'https://github.com/o/demo', version: '2.0.0', description: 'demo', ...catalogExtra }] }))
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

function request(port, method, path, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body)
    const req = http.request({
      host: '127.0.0.1', port, path, method,
      headers: payload === null ? { origin: 'http://127.0.0.1:' + port } : {
        'content-type': 'application/json', origin: 'http://127.0.0.1:' + port, 'content-length': Buffer.byteLength(payload)
      }
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }))
    })
    req.on('error', reject)
    if (payload !== null) req.end(payload); else req.end()
  })
}

console.log('\n[1] N6：updateBundle 预检 invalid-spec 的准确文案（不再误报地址格式不对）')

await check('目标版本不比当前新 ⇒ 说版本不比当前新；来源不可更新 ⇒ 说来源不支持', async () => {
  for (const [diagnostic, pattern] of [
    ['2.0.0 is not a version newer than the installed 3.0.0', /不比当前已装版本新/],
    ['demo-plugin is installed neither from a registry under its own name nor from a Git commit', /安装来源不支持在市场里直接更新/],
  ]) {
    const manager = {
      async listBundles() { return [BUNDLE] },
      async updateBundle(name, version) {
        return { from: '1.0.0', to: version, step: 'check', result: { application: 'failed', changed: false, stage: 'install', target: name, error: { code: 'invalid-spec', diagnostic } } }
      },
      async installBundle() { return { application: 'applied' } }
    }
    const s = await serve(manager)
    try {
      const res = await request(s.port, 'POST', '/plugin-market/install', { name: 'demo-plugin', spec: 'https://github.com/o/demo', kind: 'update' })
      assert.equal(res.json.application, 'failed')
      assert.match(res.json.error.message, pattern, `diagnostic=${diagnostic} 实际 message=${res.json.error.message}`)
      assert.doesNotMatch(res.json.error.message, /安装地址的格式不对/)
      assert.equal(res.json.restored, undefined, '预检拒绝没有回装，不应带 restored 字段')
    } finally { s.close() }
  }
})

console.log('\n[2] N6：git pinned commit 更新走官方 updateBundle 并带 options.spec')

await check('合法同源 gitSpec ⇒ updateBundle(name, version, { spec })，不调用 installBundle', async () => {
  const sha = 'a'.repeat(40)
  const calls = { update: [], install: [] }
  const manager = {
    async listBundles() { return [{ ...BUNDLE, update: 'git', source: 'https://github.com/o/demo#' + sha }] },
    async updateBundle(name, version, options) {
      calls.update.push({ name, version, options })
      return { from: '1.0.0', to: version, step: 'install', result: { application: 'applied', changed: true } }
    },
    async installBundle(...args) { calls.install.push(args); return { application: 'applied' } }
  }
  const gitUrl = 'https://github.com/o/demo'
  const s = await serve(manager, { npm: null, url: gitUrl + '#' + sha, spec: gitUrl + '#' + sha, version: '2.0.0' })
  try {
    const gitSpec = gitUrl + '#' + sha
    const res = await request(s.port, 'POST', '/plugin-market/install', { name: 'demo-plugin', spec: gitUrl, kind: 'update', gitSpec })
    assert.equal(res.json.application, 'applied', JSON.stringify(res.json))
    assert.equal(calls.update.length, 1, 'git 更新必须调用 updateBundle')
    assert.equal(calls.update[0].options.spec, gitSpec, 'options.spec 必须传 pinned git spec')
    assert.equal(calls.install.length, 0, '不得退回 installBundle')
  } finally { s.close() }
})

await check('异源 gitSpec（别的仓库）⇒ 400 拒绝，不调用 updateBundle/installBundle', async () => {
  const calls = { update: 0, install: 0 }
  const manager = {
    async listBundles() { return [BUNDLE] },
    async updateBundle() { calls.update += 1; return { application: 'applied' } },
    async installBundle() { calls.install += 1; return { application: 'applied' } }
  }
  const s = await serve(manager, { npm: null, url: 'https://github.com/o/demo#' + 'a'.repeat(40) })
  try {
    const res = await request(s.port, 'POST', '/plugin-market/install', {
      name: 'demo-plugin', spec: 'https://github.com/o/demo', kind: 'update',
      gitSpec: 'https://github.com/evil/other#' + 'b'.repeat(40)
    })
    assert.equal(res.status, 400)
    assert.equal(calls.update + calls.install, 0)
  } finally { s.close() }
})

await check('update-state 事件把阶段同步到作业 publicView.phase', async () => {
  let captured = null
  let finishUpdate
  const manager = {
    async listBundles() { return [BUNDLE] },
    async updateBundle(name, version, options) {
      captured = { requestId: options.requestId, emit: null }
      if (captured.emit) captured.emit({ requestId: options.requestId, step: 'restoring' })
      return new Promise((resolve) => { finishUpdate = resolve })
    },
    async installBundle() { return { application: 'applied' } }
  }
  const handlers = []
  const route = { handler: null }
  const catalogServer = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ count: 1, plugins: [{ id: 'o/demo', name: 'demo-plugin', npm: 'demo-plugin', version: '2.0.0' }] })) })
  await listenLocal(catalogServer)
  process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:' + catalogServer.address().port + '/plugins.json'
  const ctx = {
    get(name) {
      if (name === 'webServer') return { register(r) { route.handler = r.handler; return () => {} } }
      if (name === 'pluginManager') return manager
      return undefined
    },
    effect(fn) { fn(); return () => {} },
    on(event, cb) { if (event === 'plugin-manager/update-state') handlers.push(cb) }
  }
  const mod = await import(entry + '?probe=' + Math.random())
  mod.apply(withTestProfile(ctx))
  assert.equal(handlers.length, 1, 'apply 应订阅官方 plugin-manager/update-state 事件')
  const server = http.createServer((req, res) => { void route.handler(req, res, { principal: { kind: 'owner' } }) })
  await listenLocal(server)
  try {
    const sub = await request(server.address().port, 'POST', '/plugin-market/install', { name: 'demo-plugin', spec: 'demo-plugin', kind: 'update', async: true })
    assert.equal(sub.status, 202)
    await new Promise((r) => setTimeout(r, 80))
    for (const cb of handlers) cb({ requestId: captured.requestId, step: 'removing' })
    const list = await request(server.address().port, 'GET', '/plugin-market/install-jobs')
    const job = list.json.active.find((j) => j.id === sub.json.job.id)
    assert.equal(job.phase, 'removing', 'publicView.phase 应反映官方 update-state 的 removing')
    finishUpdate({ from: '1.0.0', to: '2.0.0', step: 'install', result: { application: 'applied', changed: true } })
  } finally { server.close(); catalogServer.close() }
})

console.log('\n[3] OPT-3：并发请求 /install-jobs 合并为一次')

await check('fetchInstallJobsShared 并发调用只触发一次底层 api.installJobs()', async () => {
  const start = clientSource.indexOf('function fetchInstallJobsShared(')
  let depth = 0, end = -1
  for (let i = clientSource.indexOf('{', start); i < clientSource.length; i += 1) {
    if (clientSource[i] === '{') depth += 1
    else if (clientSource[i] === '}') { depth -= 1; if (depth === 0) { end = i + 1; break } }
  }
  const src = clientSource.slice(start, end)
  let calls = 0
  const sandbox = { Promise }
  vm.createContext(sandbox)
  const fn = new vm.Script(`${src}; fetchInstallJobsShared`).runInContext(sandbox)
  const api = { installJobs: async () => { calls += 1; await new Promise((r) => setTimeout(r, 20)); return { active: [], finished: [] } } }
  const results = await Promise.all([fn(api), fn(api), fn(api), fn(api)])
  assert.equal(calls, 1, `4 个并发轮询应合并为 1 次请求，实际 ${calls}`)
  assert.equal(results.length, 4)
  await fn(api)
  assert.equal(calls, 2, '在飞请求结束后下一次调用应正常重新拉取')
})


console.log('\n[4] P0-1/P0-2：官方 install-state/install-log 事件 → 队列 attempt 与脱敏诊断')

await check('install-state 更新 attempt；install-log 入缓冲已脱敏；/diagnostics 不含凭据与本机路径', async () => {
  const os = await import('node:os')
  let captured = null
  let finishUpdate
  const manager = {
    async listBundles() { return [BUNDLE] },
    async updateBundle(name, version, options) {
      captured = { requestId: options.requestId }
      return new Promise((resolve) => { finishUpdate = resolve })
    },
    async installBundle() { return { application: 'applied' } }
  }
  const handlers = {}
  const route = { handler: null }
  const catalogServer = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ count: 1, plugins: [{ id: 'o/demo', name: 'demo-plugin', npm: 'demo-plugin', version: '2.0.0' }] })) })
  await listenLocal(catalogServer)
  process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:' + catalogServer.address().port + '/plugins.json'
  const ctx = {
    get(name) {
      if (name === 'webServer') return { register(r) { route.handler = r.handler; return () => {} } }
      if (name === 'pluginManager') return manager
      return undefined
    },
    effect(fn) { fn(); return () => {} },
    on(event, cb) { (handlers[event] ??= []).push(cb) }
  }
  const mod = await import(entry + '?probe=' + Math.random())
  mod.apply(withTestProfile(ctx))
  assert.ok((handlers['plugin-manager/install-state'] || []).length === 1, '应订阅 install-state')
  assert.ok((handlers['plugin-manager/install-log'] || []).length === 1, '应订阅 install-log')
  const server = http.createServer((req, res) => { void route.handler(req, res, { principal: { kind: 'owner' } }) })
  await listenLocal(server)
  try {
    const port = server.address().port
    const sub = await request(port, 'POST', '/plugin-market/install', { name: 'demo-plugin', spec: 'demo-plugin', kind: 'update', async: true })
    await new Promise((r) => setTimeout(r, 80))
    const rid = captured.requestId
    for (const cb of handlers['plugin-manager/install-state']) cb({ requestId: rid, phase: 'installing', attempt: { registry: 'https://registry.npmjs.org/', index: 2, total: 3 } })
    for (const cb of handlers['plugin-manager/install-log']) cb({ requestId: rid, text: 'Downloading from https://user:topsecret@registry.example.com/\nresolving token=npm_' + 'a'.repeat(30) + '\npath ' + os.homedir() + '\\.dsh' })
    const list = await request(port, 'GET', '/plugin-market/install-jobs')
    const job = list.json.active.find((j) => j.id === sub.json.job.id)
    assert.equal(job.phase, 'installing')
    assert.equal(job.attempt.index, 2)
    assert.equal(job.attempt.total, 3)
    assert.ok(job.logTail.length >= 2, '日志尾部应入缓冲')
    assert.ok(!JSON.stringify(job.logTail).includes('topsecret'), 'URL 密码不得进 logTail')
    assert.ok(!JSON.stringify(job.logTail).includes(os.homedir()), '本机 home 不得进 logTail')
    const diag = await request(port, 'GET', '/plugin-market/install-jobs/diagnostics?id=' + sub.json.job.id)
    assert.equal(diag.json.ok, true)
    assert.ok(!diag.json.text.includes('topsecret') && !diag.json.text.includes(os.homedir()))
    finishUpdate({ from: '1.0.0', to: '2.0.0', step: 'install', result: { application: 'applied', changed: true } })
  } finally { server.close(); catalogServer.close() }
})
console.log('')
if (failures.length > 0) {
  console.log(`更新预检/git/合并轮询回归：${passed}/${passed + failures.length} 通过，失败：${failures.map((f) => f.name).join('；')}`)
  process.exit(1)
}
console.log(`更新预检/git/合并轮询回归：${passed}/${passed} 全通过`)