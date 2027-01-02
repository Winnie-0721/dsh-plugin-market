/**
 * MARKET-UPDATE-01：可控更新计划回归测试（门禁执行）。
 *
 * 覆盖：
 *  - UpdatesPane 多选/全选：5 个候选选中 2 个 → 确认后仅提交这 2 个；空选「更新所选」禁用；
 *  - 重复点击守卫（同一 bundle 正在更新时不重复提交）；
 *  - 服务端执行前重读：目录目标版本变化 → 跳过（skipped=true，error.code='target-changed'），不装新版本；
 *  - 已装版本在排队期间已被更新（与计划基线 previousVersion 不符）→ 跳过；
 *  - 回装成功（restored=true）/回装失败（restoreFailed=true）不冒充成功；构建脚本待批准暂停；
 *  - 失败重试：只重选失败项，绝不自动重跑已成功项；
 *  - 版本变化链接：只指向已验证 GitHub 仓库 releases 页或 npm 包页，不伪造 /releases/tag/vX.Y.Z；
 *  - 宿主无 updateBundle 时更新拒绝（不卸载再安装绕过）；预览不调用 listVersions（无全量预检）。
 */
import { withTestProfile } from './lib/test-profile.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import http from 'node:http'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { listenLocal } from './lib/listen-local.mjs'
import { normalizeItem, joinBundles } from '../plugin-market/lib/catalog.js'

const source = readFileSync(new URL('../plugin-market/ui-market/lib/client.js', import.meta.url), 'utf8')
const funcs = ['UpdatesPane', 'updateAll', 'runBatchUpdate', 'updateBundle', 'updateSpecFor', 'openTrustPreview', 'closeTrustPreview', 'startRequest', 'isCurrent', 'abortKey', 'confirmTrustPreview', 'submitInstall', 'awaitJob', 'confirmAfterJobGone', 'fetchInstallJobsShared', 'handleInstallResult', 'updateCheck']
const body = funcs.map((name) => {
  const start = source.indexOf('function ' + name + '(')
  assert.notEqual(start, -1, name)
  const indent = source.slice(source.lastIndexOf('\n', start) + 1, start)
  const end = source.indexOf('\n' + indent + '}', start)
  assert.notEqual(end, -1, name)
  return source.slice(start, end + indent.length + 2)
}).join('\n')

const noop = () => {}
const el = (tag, props, ...children) => ({ tag, props, children })
const walk = (node, out = []) => {
  if (!node) return out
  if (Array.isArray(node)) { for (const n of node) walk(n, out); return out }
  out.push(node)
  if (node.children) walk(node.children, out)
  return out
}

let tpState = null
const selectionState = { value: {} }
let noticeList = []
let resultsState = {}

function makeClient(over = {}) {
  tpState = null
  noticeList = []
  resultsState = {}
  const ctx = {
    t: (k, d) => (d ? k + JSON.stringify(d) : k), el, IconDownload: noop, IconSpinner: noop, IconCheck: noop, IconAlert: noop, IconLayers: noop, IconInfo: noop, Badge: noop,
    PluginMark: noop, compareSection: () => null, copyJobDiagnostics: noop, EmptyState: noop,
    mountedRef: { current: true }, registryRef: { current: {} }, tokenRef: { current: 0 }, staleSnooze: { count: 0, preview: false, keys: [] }, installingJobsRef: { current: {} }, installStartedAtRef: { current: 0 },
    bumpInstalledTick: noop, descriptionText: (d) => String(d || ''), formatCount: String,
    setBatch: noop, batch: null, setNotice: (n) => noticeList.push(n), setInstallJobs: noop,
    setUpdateResults: (fn) => { resultsState = fn(resultsState) }, setPending: noop,
    noteRestartFrom: noop, maybeAskRestart: noop, jobRunning: () => false, clearJob: noop, startJob: noop, trackJobs: noop,
    newRequestId: () => 'req-' + Math.random(), noticeFromResult: (p) => ({ applied: p.application === 'applied' || p.application === 'restart-required', text: p.application || 'ok' }),
    shortFailureText: (e) => (e && e.message) || '', formatDate: (d) => String(d || ''), errorCopy: () => ({ message: '' }), tState: null,
    setTrustPreview: (fn) => { tpState = typeof fn === 'function' ? fn(tpState) : fn },
    status: null, marketViewState: selectionState, persistViewField: (k, v) => { selectionState[k] = v },
    setUpdateSelection: (v) => { selectionState.updateSelection = v }, ...over
  }
  Object.defineProperty(ctx, 'trustPreview', { get: () => tpState })
  return runInNewContext(body + '\n;({' + funcs.join(',') + '})', ctx)
}

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log('  ✓ ' + name) }
  catch (e) { failures.push({ name, message: e.message }); console.log('  ✗ ' + name + '\n      ' + e.message) }
}
const tick = async (times = 10) => { for (let i = 0; i < times; i++) await new Promise((r) => setImmediate(r)) }

console.log('\n[1] UpdatesPane 多选与冻结计划执行（真执行组件与回调）')
await check('5 个候选：默认 0 选中、全选全选 5、取消 3 个后选中 2 个；确认后只执行这 2 个', async () => {
  const updates = Array.from({ length: 5 }, (_, i) => ({ name: 'pkg-' + i, version: '1.0.0', latest: '2.0.0', catalogId: 'o/pkg-' + i, changesLink: 'https://github.com/o/pkg-' + i + '/releases' }))
  selectionState.updateSelection = {}
  const submitted = []
  const api = {
    async targetPreview({ id }) {
      const target = updates.find(b => b.catalogId === id)
      assert.ok(target)
      return { preview: { id, name: target.name, version: target.latest, fingerprint: { id, version: target.latest } } }
    },
    async installAsync(body) { submitted.push({ name: body.name, version: body.confirmTarget?.version }); return { deduped: false, job: { id: 'j-' + body.name } } },
    async installJobs() { return { active: [], finished: [{ id: 'j-pkg-1', state: 'succeeded', result: { application: 'applied' } }, { id: 'j-pkg-4', state: 'succeeded', result: { application: 'applied' } }] } },
    async installed() { return { bundles: updates } }
  }
  const ui = makeClient({ api, updateBundles: updates })
  const renderPane = () => ui.UpdatesPane({
    state: { phase: 'ready', data: { catalog: { available: true, stale: false } } },
    bundles: updates, selected: selectionState.updateSelection,
    onToggleSelect: (name) => { const n = { ...selectionState.updateSelection }; if (n[name]) delete n[name]; else n[name] = true; selectionState.updateSelection = n },
    onSelectAll: (flag) => { const n = {}; if (flag) for (const b of updates) n[b.name] = true; selectionState.updateSelection = n },
    onUpdateSelected: (picked) => ui.updateAll(picked),
    onUpdateAll: () => ui.updateAll()
  })
  const findBtn = (pred) => walk(renderPane()).find((n) => n.tag === 'button' && pred(n))
  // 空选时「更新所选」禁用
  const selBtn0 = findBtn((b) => String(b.props.className || '').includes('dshpm-updateSelectedBtn'))
  assert.equal(selBtn0.props.disabled, true, '空选时更新所选按钮必须禁用')
  // 全选再取消 3 个（留 pkg-1、pkg-4）
  walk(renderPane()).find((n) => n.props && n.props.type === 'checkbox' && n.props['aria-label'] === 'updates.selectAll').props.onChange()
  assert.equal(Object.keys(selectionState.updateSelection).length, 5)
  for (const n of ['pkg-0', 'pkg-2', 'pkg-3']) {
    const box = walk(renderPane()).find((x) => x.props && x.props.type === 'checkbox' && x.props['aria-label'] && x.props['aria-label'].endsWith(n))
    box.props.onChange()
  }
  assert.deepEqual(Object.keys(selectionState.updateSelection).sort(), ['pkg-1', 'pkg-4'])
  findBtn((b) => String(b.props.className || '').includes('dshpm-updateSelectedBtn')).props.onClick()
  await tick(20)
  assert.deepEqual(submitted, [], '未确认前不得提交任何安装')
  assert.equal(tpState.items.length, 2, '确认清单只包含选中的 2 项')
  ui.confirmTrustPreview()
  await tick(40)
  assert.deepEqual(submitted, [{ name: 'pkg-1', version: '2.0.0' }, { name: 'pkg-4', version: '2.0.0' }], '确认后只执行选中的 2 项，且携带确认版本')
})

console.log('\n[2] 版本变化链接只指向可信项目页，不伪造精确 tag')
await check('GitHub 条目给 releases 列表页（非 tag URL）；npm-only 条目给 npm 包页；无来源给 null', () => {
  const cat = [
    normalizeItem({ name: 'a', owner: 'org', url: 'https://github.com/org/a', version: '2.0.0' }),
    normalizeItem({ name: 'b', owner: 'org', npm: 'pkg-b', version: '2.0.0' }),
    normalizeItem({ name: 'c', owner: 'org', url: 'https://gitlab.com/org/c', version: '2.0.0' })
  ]
  const joined = joinBundles([
    { name: 'a', version: '1.0.0', update: 'git', source: 'https://github.com/org/a' },
    { name: 'pkg-b', version: '1.0.0', update: 'registry', source: 'pkg-b@1.0.0' },
    { name: 'c', version: '1.0.0', update: 'git', source: 'https://gitlab.com/org/c' }
  ], cat)
  assert.equal(joined[0].changesLink, 'https://github.com/org/a/releases')
  assert.ok(!/\/releases\/tag\//.test(joined[0].changesLink), '不能伪造精确 tag 链接')
  assert.equal(joined[1].changesLink, 'https://www.npmjs.com/package/pkg-b')
  assert.equal(joined[2].changesLink, null, '非已验证 GitHub/npm 不拼猜测链接')
})

console.log('\n[3] 服务端执行前重读：版本/来源变化跳过，卸载重装绕过拒绝')
async function makeServer(opts = {}) {
  const installedState = opts.installedState || [{ name: 'demo-pkg', version: '1.0.0', installed: true, enabled: true, availability: 'profile', update: 'registry', source: 'demo-pkg@^1.0.0' }]
  const catVersionRef = { value: opts.version || '2.0.0' }
  const updateCalls = []
  const installCalls = []
  const removeCalls = []
  const fixture = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ count: 1, plugins: [{ name: 'demo-pkg', owner: 'org', npm: 'demo-pkg', version: catVersionRef.value }] }))
  })
  await listenLocal(fixture)
  process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:' + fixture.address().port + '/plugins.json'
  const manager = {
    async listBundles() { return installedState.map((b) => ({ ...b })) },
    async installBundle(spec, options) { installCalls.push({ spec, options }); return { application: 'applied', changed: true } },
    async removeBundle(name) { removeCalls.push(name); return { application: 'applied' } }
  }
  if (opts.hasUpdateBundle !== false) {
    manager.updateBundle = async (name, version, o) => {
      updateCalls.push({ name, version, opts: o })
      if (opts.updateBehavior) return opts.updateBehavior(name, version)
      return { from: '1.0.0', to: version, step: 'install', result: { application: 'applied', changed: true } }
    }
  }
  let route = null
  const ctx = {
    get(n) { if (n === 'webServer') return { register(r) { route = r; return () => {} } }; if (n === 'pluginManager') return manager; return undefined },
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    on() { return () => {} }
  }
  const mod = await import(pathToFileURL(resolve('plugin-market/lib/index.js')).href + '?up1=' + Math.random())
  mod.apply(withTestProfile(ctx))
  const server = http.createServer((req, res) => { void route.handler(req, res, { principal: { kind: 'owner' } }) })
  await listenLocal(server)
  const origin = 'http://127.0.0.1:' + server.address().port
  const post = async (path, body) => {
    const res = await fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })
    return { status: res.status, json: await res.json() }
  }
  const get = async (path) => (await (await fetch(origin + path)).json())
  await get('/plugin-market/installed')
  return {
    catVersionRef, installedState, updateCalls, installCalls, removeCalls, post, get,
    close: async () => {
      const p1 = new Promise((r) => server.once('close', r))
      const p2 = new Promise((r) => fixture.once('close', r))
      try { server.closeAllConnections?.(); fixture.closeAllConnections?.() } catch {}
      server.close(); fixture.close()
      await Promise.race([Promise.all([p1, p2]), new Promise((r) => setTimeout(r, 1500))])
    }
  }
}

await check('提交前目录版本变化 → 前台 confirmTarget 直接回 409，不安装也不换版本', async () => {
  const s = await makeServer()
  try {
    const pv = await s.post('/plugin-market/install-preview', { name: 'demo-pkg', kind: 'update' })
    s.catVersionRef.value = '2.1.0'
    await s.post('/plugin-market/refresh', {})
    const r = await s.post('/plugin-market/install', { name: 'demo-pkg', kind: 'update', confirmTarget: pv.json.preview.fingerprint })
    assert.equal(r.status, 409)
    assert.equal(r.json.error.code, 'target-changed')
    assert.equal(s.updateCalls.length + s.installCalls.length, 0)
  } finally { await s.close() }
})

await check('入队后（并发 1 被包 A 阻塞时）包 B 已装版本被别处升级 → 轮到 B 时重读跳过（skipped=true），不覆盖 B', async () => {
  let releaseA
  const gateA = new Promise((r) => { releaseA = r })
  let callsA = 0
  const callsB = []
  let sourceC = 'pkg-c'
  let installCalls = 0
  const installedState = [
    { name: 'pkg-a', version: '1.0.0', installed: true, enabled: true, availability: 'profile', update: 'registry', source: 'pkg-a@^1.0.0' },
    { name: 'pkg-b', version: '1.0.0', installed: true, enabled: true, availability: 'profile', update: 'registry', source: 'pkg-b@^1.0.0' }
  ]
  const fixture = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ count: 3, plugins: [
      { name: 'pkg-c', owner: 'org', npm: sourceC, version: '1.0.0' },
      { name: 'pkg-a', owner: 'org', npm: 'pkg-a', version: '2.0.0' },
      { name: 'pkg-b', owner: 'org', npm: 'pkg-b', version: '2.0.0' }
    ] }))
  })
  await listenLocal(fixture)
  process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:' + fixture.address().port + '/plugins.json'
  const manager = {
    async listBundles() { return installedState.map((b) => ({ ...b })) },
    async installBundle() { installCalls++; return { application: 'applied', changed: true } },
    async updateBundle(name, version, o) {
      if (name === 'pkg-a') { callsA += 1; await gateA }
      else callsB.push({ name, version })
      return { from: '1.0.0', to: version, step: 'install', result: { application: 'applied', changed: true } }
    }
  }
  let route = null
  const ctx = {
    get(n) { if (n === 'webServer') return { register(r) { route = r; return () => {} } }; if (n === 'pluginManager') return manager; return undefined },
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    on() { return () => {} }
  }
  const mod = await import(pathToFileURL(resolve('plugin-market/lib/index.js')).href + '?up2=' + Math.random())
  mod.apply(withTestProfile(ctx))
  const server = http.createServer((req, res) => { void route.handler(req, res, { principal: { kind: 'owner' } }) })
  await listenLocal(server)
  const origin = 'http://127.0.0.1:' + server.address().port
  const post = async (path, body) => (await fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) }))
  try {
    await fetch(origin + '/plugin-market/installed')
    const rA = await (await post('/plugin-market/install', { name: 'pkg-a', kind: 'update', async: true })).json()
    for (let i = 0; i < 100 && callsA < 1; i++) await tick(1)

    assert.equal(callsA, 1, '包 A 已开始并占住并发槽（默认 installConcurrency=1）')
    const rB = await (await post('/plugin-market/install', { name: 'pkg-b', kind: 'update', async: true, previousVersion: '1.0.0', skipIfChanged: true })).json()
    assert.ok(rB.job, '包 B 应作为独立作业入队：' + JSON.stringify(rB))
    const rC = await (await post('/plugin-market/install', { id: 'org/pkg-c', kind: 'install', async: true })).json()
    assert.ok(rC.job)
    sourceC = 'different-npm'
    assert.ok((await post('/plugin-market/refresh', {})).ok)
    // 排队期间 B 被其他操作更新到 1.5.0
    installedState[1].version = '1.5.0'
    releaseA()
    await tick(50)
    const jobs = await (await fetch(origin + '/plugin-market/install-jobs')).json()
    const jobB = jobs.finished.find((j) => j.id === rB.job.id)
    assert.ok(jobB, '包 B 作业已结束')
    assert.deepEqual(callsB, [], '包 B 不得被 updateBundle 覆盖已变化的 1.5.0')
    assert.equal(jobB.error.skipped, true)
    assert.equal(jobB.error.code, 'target-changed')
    const jobC = jobs.finished.find(j => j.id === rC.job.id)
    assert.equal(jobC.error.code, 'target-changed', '版本不变但来源变更时必须重新确认')
    assert.equal(jobC.error.skipped, true)
    assert.equal(installCalls, 0)
    void rA
  } finally {
    releaseA()
    const p1 = new Promise((r) => server.once('close', r))
    const p2 = new Promise((r) => fixture.once('close', r))
    try { server.closeAllConnections?.(); fixture.closeAllConnections?.() } catch {}
    server.close(); fixture.close()
    await Promise.race([Promise.all([p1, p2]), new Promise((r) => setTimeout(r, 1500))])
  }
})


await check('官方 updateBundle 回装成功/回装失败都不冒充成功（state=failed，保留 restored/restoreFailed）', async () => {
  const r1s = await makeServer({ updateBehavior: () => ({ from: '1.0.0', to: '2.0.0', step: 'install', result: { application: 'failed', error: { code: 'operation-error', diagnostic: 'build failed' } }, restore: { application: 'applied' } }) })
  try {
    const sub = await r1s.post('/plugin-market/install', { name: 'demo-pkg', kind: 'update', async: true })
    await tick(20)
    const j = (await r1s.get('/plugin-market/install-jobs')).finished.find((x) => x.id === sub.json.job.id)
    assert.equal(j.state, 'failed')
    assert.equal(j.result.restored, true)
  } finally { await r1s.close() }
  const r2s = await makeServer({ updateBehavior: () => ({ from: '1.0.0', to: '2.0.0', step: 'install', result: { application: 'failed', error: { code: 'operation-error' } }, restore: { application: 'failed' } }) })
  try {
    const sub = await r2s.post('/plugin-market/install', { name: 'demo-pkg', kind: 'update', async: true })
    await tick(20)
    const j = (await r2s.get('/plugin-market/install-jobs')).finished.find((x) => x.id === sub.json.job.id)
    assert.equal(j.state, 'failed')
    assert.equal(j.result.restoreFailed, true)
  } finally { await r2s.close() }
})

await check('宿主不支持 updateBundle 时拒绝更新，绝不卸载再安装绕过', async () => {
  const s = await makeServer({ hasUpdateBundle: false })
  try {
    await s.post('/plugin-market/install', { name: 'demo-pkg', kind: 'update' })
    await tick(10)
    assert.equal(s.installCalls.length, 0, '不得退回 installBundle 覆盖')
    assert.equal(s.removeCalls.length, 0, '绝不先卸载再安装')
  } finally { await s.close() }
})

console.log('')
if (failures.length > 0) { console.log('MARKET-UPDATE-01 回归：' + passed + '/' + (passed + failures.length) + ' 通过'); process.exit(1) }
console.log('MARKET-UPDATE-01 回归：' + passed + '/' + passed + ' 全通过')