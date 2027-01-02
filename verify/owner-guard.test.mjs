/**
 * MARKET-SAFE-01：/plugin-market/* 前缀路由的 owner 授权门禁测试。
 * 契约：WebRoute handler(req, res, peer)；官方 Exact Connection Fetch 路由对 peer.principal.kind !== 'owner' 返回 403。
 * 同源（Origin 正确）不等于 owner：所有拒绝用例都带合法同源头，确保拒绝原因是身份而非 Origin。
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { isOwnerPeer } from '../plugin-market/lib/http.js'
import { listenLocal } from './lib/listen-local.mjs'

assert.equal(isOwnerPeer({ principal: { kind: 'owner' } }), true)
assert.equal(isOwnerPeer({ principal: { kind: 'user' } }), false)
assert.equal(isOwnerPeer({ principal: {} }), false)
assert.equal(isOwnerPeer({}), false)
assert.equal(isOwnerPeer(null), false)
assert.equal(isOwnerPeer(undefined), false)

let capturedRoute = null
const managerCalls = []
const manager = {
  async installBundle(...args) { managerCalls.push(['install', ...args]); return { application: 'applied' } },
  async removeBundle(...args) { managerCalls.push(['remove', ...args]); return { application: 'applied' } },
  async setBundleEnabled(...args) { managerCalls.push(['toggle', ...args]); return { application: 'applied' } }
}
const ctx = {
  get(name) {
    if (name === 'webServer') return { register(r) { capturedRoute = r; return () => { capturedRoute = null } } }
    if (name === 'pluginManager') return manager
    return undefined
  },
  effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
  on() { return () => {} }
}
const mod = await import(pathToFileURL(resolve('plugin-market/lib/index.js')).href)
mod.apply(ctx)
assert.ok(capturedRoute, 'webServer.register 已注册')
assert.equal(capturedRoute.path, '/plugin-market')
assert.equal(capturedRoute.auth, 'required', '路由声明 auth: required')

let nextPeer = undefined
const server = http.createServer((req, res) => { void capturedRoute.handler(req, res, nextPeer) })
await listenLocal(server)
const port = server.address().port
const origin = 'http://127.0.0.1:' + port

async function call(method, path, peer, body, extraHeaders = {}) {
  nextPeer = peer
  const payload = body === undefined ? null : JSON.stringify(body)
  return await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, path, method,
      headers: { origin, host: '127.0.0.1:' + port, 'sec-fetch-site': 'same-origin', ...extraHeaders, ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) }
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try { json = JSON.parse(text) } catch {}
        resolve({ status: res.statusCode, json, text })
      })
    })
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

const nonOwnerPeers = [{ principal: { kind: 'viewer' } }, { principal: { kind: 'guest' } }, { principal: { kind: 'liveshare-viewer' } }, { principal: {} }, {}, null, undefined]
const endpoints = [
  ['GET', '/plugin-market/status', undefined],
  ['GET', '/plugin-market/health', undefined],
  ['GET', '/plugin-market/catalog', undefined],
  ['GET', '/plugin-market/installed', undefined],
  ['GET', '/plugin-market/market-prefs', undefined],
  ['GET', '/plugin-market/install-jobs', undefined],
  ['GET', '/plugin-market/self-update', undefined],
  ['POST', '/plugin-market/install', { name: 'some-plugin' }],
  ['POST', '/plugin-market/compare-manifest', { manifest: {} }],
  ['GET', '/plugin-market/export-manifest', undefined],
  ['POST', '/plugin-market/install-preview', { id: 'some-plugin' }],
  ['POST', '/plugin-market/remove', { name: 'some-plugin' }],
  ['POST', '/plugin-market/toggle', { name: 'some-plugin', enabled: false }],
  ['POST', '/plugin-market/market-prefs', { pluginsTab: false }],
  ['POST', '/plugin-market/update-snooze', { action: 'snooze', name: 'x', version: '1.0.0' }],
  ['POST', '/plugin-market/refresh', {}],
  ['POST', '/plugin-market/self-update', {}],
  ['POST', '/plugin-market/restart', {}],
  ['POST', '/plugin-market/install-jobs/cancel', { id: 'x' }]
]

let checks = 0
try {
  for (const peer of nonOwnerPeers) {
    for (const [method, path, body] of endpoints) {
      const r = await call(method, path, peer, body)
      assert.equal(r.status, 403, method + ' ' + path + ' 对 ' + JSON.stringify(peer) + ' 应返回 403，实际 ' + r.status + ': ' + r.text)
      assert.equal(r.json?.ok, false)
      assert.equal(r.json?.error?.code, 'owner-required')
      checks += 1
    }
  }
  const spoof = await call('POST', '/plugin-market/install', { principal: { kind: 'viewer' } }, { name: 'evil' }, { 'x-peer-kind': 'owner', 'x-principal-kind': 'owner' })
  assert.equal(spoof.status, 403, '伪造请求头不能绕过 peer 校验')
  checks += 1

  const st = await call('GET', '/plugin-market/status', { principal: { kind: 'owner' } })
  assert.equal(st.status, 200)
  assert.equal(st.json?.ok, true)
  checks += 1

  const cross = await new Promise((resolve, reject) => {
    nextPeer = { principal: { kind: 'owner' } }
    const req = http.request({ host: '127.0.0.1', port, path: '/plugin-market/refresh', method: 'POST', headers: { origin: 'https://evil.example', host: '127.0.0.1:' + port, 'content-type': 'application/json', 'content-length': '2' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)) })
    req.on('error', reject)
    req.end('{}')
  })
  assert.equal(cross, 403, 'owner + 跨站 Origin 写操作仍应被 403 cross-origin 拒绝')
  checks += 1

  assert.equal(managerCalls.length, 0, '非 owner 或跨站请求不得触发任何 pluginManager 写调用')
  console.log('owner-guard：全部通过（共 ' + checks + ' 组断言：非 owner/匿名全部 403 且不触发写调用，owner 正常访问）')
} finally {
  server.close()
  await once(server, 'close')
}
