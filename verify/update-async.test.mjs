/**
 * 异步更新与回滚语义的行为回归（门禁执行）。
 *
 * 报告 N2/N3 的关键漏洞是：客户端实际走 async:true，而旧测试只测同步分支，
 * 所以队列丢 npm/expectedVersion、失败回装被当成成功这两类问题全漏了。
 * 这里用真实 lib/index.js + lib/install-jobs.js 起本地 HTTP 服务，发真实
 * async:true 请求并轮询 /install-jobs 到终态，观察 manager 实际调用了什么。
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

async function waitJob(port, jobId, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const list = await request(port, 'GET', '/plugin-market/install-jobs')
    const found = [...(list.json.active || []), ...(list.json.finished || [])].find((j) => j.id === jobId)
    if (found && found.state !== 'queued' && found.state !== 'running') return found
    await new Promise((r) => setTimeout(r, 30))
  }
  throw new Error('作业在超时内没有到达终态：' + jobId)
}

console.log('\n[1] 真实异步路径（async:true）')
await check('异步 kind=update 经过队列后仍调用 updateBundle，传 npm 名与目录版本', async () => {
  const calls = { update: [], install: [] }
  const manager = {
    async listBundles() { return [BUNDLE] },
    async updateBundle(name, version, options) { calls.update.push({ name, version, options }); return { from: '1.0.0', to: version, step: 'install', result: { application: 'applied', changed: true, version: '1.0.0' } } },
    async installBundle(spec, options) { calls.install.push({ spec, options }); return { application: 'failed', changed: false, error: { code: 'already-installed' } } }
  }
  const s = await serve(manager)
  try {
    const accepted = await request(s.port, 'POST', '/plugin-market/install', { name: 'demo-plugin', spec: 'demo-plugin', kind: 'update', async: true })
    assert.equal(accepted.status, 202)
    const job = await waitJob(s.port, accepted.json.job.id)
    assert.equal(job.state, 'succeeded', '异步更新作业应成功，实际=' + job.state + ' error=' + JSON.stringify(job.error))
    assert.equal(calls.update.length, 1, '异步更新必须调用官方 updateBundle')
    assert.equal(calls.install.length, 0, '异步更新不得退回 installBundle')
    assert.equal(calls.update[0].name, 'demo-plugin')
    assert.equal(calls.update[0].version, '2.0.0')
    const report = await request(s.port, 'GET', '/plugin-market/health')
    const op = report.json.recentOps[0]
    assert.equal(op.packageName, 'demo-plugin')
    assert.equal(op.version, '2.0.0', '摘要记录目录目标版本，不是宿主回显的旧版本')
    assert.equal(op.code, 'version-mismatch')
    assert.ok(report.json.health.findings.some(f => f.code === 'update-unverified'))
  } finally { s.close() }
})

console.log('\n[2] 失败回装旧版：同步与异步都必须报「未更新」')
await check('updateBundle 失败且 restore 成功时，application=failed、restored=true、异步作业 failed', async () => {
  const failedResult = { application: 'failed', changed: false, stage: 'install', target: 'demo-plugin@2.0.0', error: { code: 'operation-error', diagnostic: 'simulated install failure' } }
  const restoreResult = { application: 'applied', changed: true, stage: 'install', target: 'demo-plugin' }
  for (const isAsync of [false, true]) {
    const manager = {
      async listBundles() { return [BUNDLE] },
      async updateBundle(name, version) { return { from: '1.0.0', to: version, step: 'install', result: failedResult, restore: restoreResult } },
      async installBundle() { return { application: 'applied', changed: true } }
    }
    const s = await serve(manager)
    try {
      const res = await request(s.port, 'POST', '/plugin-market/install', { name: 'demo-plugin', spec: 'demo-plugin', kind: 'update', async: isAsync })
      if (!isAsync) {
        assert.equal(res.json.ok, false)
        assert.equal(res.json.application, 'failed', '回装成功不等于更新成功')
        assert.equal(res.json.restored, true, '响应应透传 restored=true')
      } else {
        assert.equal(res.status, 202)
        const job = await waitJob(s.port, res.json.job.id)
        assert.equal(job.state, 'failed', '回装旧版的异步作业终态必须是 failed')
        assert.equal(job.result.application, 'failed', '异步结果不得伪装成 applied')
      }
    } finally { s.close() }
  }
})

console.log('')
if (failures.length > 0) {
  console.log(`异步更新语义：${passed}/${passed + failures.length} 通过，${failures.length} 失败`)
  process.exit(1)
}
console.log(`异步更新语义：${passed}/${passed} 通过`)