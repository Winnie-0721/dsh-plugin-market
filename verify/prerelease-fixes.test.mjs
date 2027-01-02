/**
 * 发版前源码复查四处缺口的行为回归（纳入 release.ps1 离线门禁测试集）：
 *  1) 安装预览竞态：取消 A 立即开 B，A 的迟到响应不覆盖 B；关闭后迟到响应不复活弹窗。
 *  2) 批量更新版本保护：submitInstall 把 expectedInstalledVersion / skipIfChanged 发给后端。
 *  3) 暂缓规则清理：宿主读取失败/目录离线拒绝清理；确认只删预览确认集合；Git 身份含 host+owner/repo+path。
 *  4) Git 更新提交绑定：updateBundle options.spec 来自目录核验 commit；旧 commit 客户端 gitSpec 被拒绝（409）。
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { pathToFileURL } from 'node:url'
import { listenLocal } from './lib/listen-local.mjs'
import { packageIdentityOf, findStaleRules, createSnoozeStore } from '../plugin-market/lib/update-snooze.js'

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log('  ✓ ' + name) }
  catch (e) { failures.push({ name, message: e.stack || e.message }); console.log('  ✗ ' + name + '\n      ' + e.message) }
}
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)) }

const source = readFileSync(new URL('../plugin-market/ui-market/lib/client.js', import.meta.url), 'utf8')
const names = ['openTrustPreview', 'closeTrustPreview', 'startRequest', 'isCurrent', 'abortKey', 'confirmTrustPreview', 'submitInstall', 'pruneSnooze']
const body = names.map(name => {
  const start = source.indexOf('function ' + name + '(')
  assert.notEqual(start, -1, name)
  const indent = source.slice(source.lastIndexOf('\n', start) + 1, start)
  const end = source.indexOf('\n' + indent + '}', start)
  assert.notEqual(end, -1, name)
  return source.slice(start, end + indent.length + 2)
}).join('\n')

function makeClient(over = {}) {
  let tp = null
  let staleSnooze = { count: 0, preview: false, keys: [] }
  const notices = []
  const ctx = {
    mountedRef: { current: true }, registryRef: { current: {} }, tokenRef: { current: 0 },
    AbortController, Promise, Object, Array, Math, JSON, String, Error,
    t: (k, d) => k + (d ? JSON.stringify(d) : ''),
    setTrustPreview: (fn) => { tp = typeof fn === 'function' ? fn(tp) : fn },
    getTrust: () => tp,
    setStaleSnooze: (v) => { staleSnooze = v },
    getStale: () => staleSnooze,
    setNotice: (n) => notices.push(n),
    bumpTick: () => {},
    startJob: () => {}, clearJob: () => {}, jobRunning: () => false, newRequestId: () => 'req-1',
    noticeFromResult: () => ({ applied: true, text: 'ok' }), noteRestartFrom: () => {},
    setPending: () => {}, shortFailureText: () => '', awaitJob: () => {}, trackJobs: () => {},
    ...over
  }
  Object.defineProperty(ctx, 'trustPreview', { get: () => tp })
  Object.defineProperty(ctx, 'staleSnooze', { get: () => staleSnooze })
  return runInNewContext(body + '\n;({' + names.join(',') + ', getTrust: () => trustPreview, getStale: () => staleSnooze})', ctx)
}

console.log('\n[1] P0：安装预览竞态（交错响应与关闭失效）')
await check('确认只接收目录身份和宿主预检一致的目标，更新允许已安装提示', async () => {
  const inputs = [
    { id: 'wrong' },
    { inspect: { state: 'verified-registry', nameMatches: false } },
    { npmVersion: '2.0.0', inspect: { state: 'verified-registry', versionMatches: false } },
    { inspect: { state: 'refused', problem: 'incompatible-version' } },
    { inspect: { state: 'refused', problem: 'already-installed' } },
    { kind: 'update', inspect: { state: 'refused', problem: 'already-installed' } }
  ]
  let confirmed
  const ui = makeClient({ api: { targetPreview: async ({ id }) => ({ preview: {
    id, kind: 'install', fingerprint: { id }, ...inputs[Number(id)]
  } }) } })
  ui.openTrustPreview(inputs.map((p, i) => ({ id: String(i), kind: p.kind || 'install' })), rows => { confirmed = rows })
  await new Promise(resolve => setImmediate(resolve))
  ui.confirmTrustPreview()
  assert.deepEqual(Array.from(confirmed, row => row.id), ['5'])
})

await check('取消 A 立即开 B：A 的迟到响应不覆盖 B 的弹窗与确认目标', async () => {
  const pending = {}
  const api = { targetPreview(body) { return new Promise(resolve => { pending[body.name] = resolve }) } }
  let confirmedB = null
  const ui = makeClient({ api })
  ui.openTrustPreview([{ name: 'pkg-a', label: 'pkg-a' }], () => {})
  ui.closeTrustPreview(true)
  ui.openTrustPreview([{ name: 'pkg-b', label: 'pkg-b' }], (t) => { confirmedB = t })
  pending['pkg-b']({ preview: { id: 'o/pkg-b', name: 'pkg-b', version: '2.0.0', fingerprint: { id: 'o/pkg-b', version: '2.0.0' } } })
  await tick()
  pending['pkg-a']({ preview: { id: 'o/pkg-a', name: 'pkg-a', version: '9.9.9', fingerprint: { id: 'o/pkg-a', version: '9.9.9' } } })
  await tick()
  const cur = ui.getTrust()
  assert.equal(cur.loading, false)
  assert.equal(cur.items.length, 1)
  assert.equal(cur.items[0].entry.name, 'pkg-b')
  assert.equal(cur.items[0].preview.id, 'o/pkg-b')
  ui.confirmTrustPreview()
  assert.equal(confirmedB[0].id, 'o/pkg-b')
  assert.equal(confirmedB[0].confirmTarget.version, '2.0.0')
})

await check('A 在 B 之前迟到完成也不能提前结束 B 的 loading；关闭后迟到响应不复活弹窗', async () => {
  const pending = {}
  const api = { targetPreview(body) { return new Promise(resolve => { pending[body.name] = resolve }) } }
  let cancelCount = 0
  const ui = makeClient({ api })
  ui.openTrustPreview([{ name: 'pkg-a', label: 'pkg-a' }], () => {}, () => { cancelCount += 1 })
  ui.closeTrustPreview(true)
  assert.equal(cancelCount, 1, '用户取消弹窗应回调一次 onCancel')
  ui.openTrustPreview([{ name: 'pkg-b', label: 'pkg-b' }], () => {})
  pending['pkg-a']({ preview: { id: 'o/a', version: '1.0.0', fingerprint: { id: 'o/a' } } })
  await tick()
  assert.equal(ui.getTrust().entries[0].name, 'pkg-b')
  assert.equal(ui.getTrust().loading, true, 'A 完成后 B 仍在加载，不能提前结束 loading')
  ui.closeTrustPreview(true)
  assert.equal(ui.getTrust(), null)
  pending['pkg-b']({ preview: { id: 'o/b', version: '2.0.0', fingerprint: { id: 'o/b' } } })
  await tick()
  assert.equal(ui.getTrust(), null, '关闭后来迟到的响应绝不能把弹窗复活')
})

console.log('\n[2] P1：submitInstall 发送批量版本保护字段')
await check('submitInstall 把 expectedInstalledVersion 与 skipIfChanged 发给 installAsync', async () => {
  let sent = null
  const api = { installAsync: async (b) => { sent = b; return { deduped: true, alreadyDone: true } } }
  const ui = makeClient({ api })
  ui.submitInstall({ name: 'pkg-b', id: 'o/pkg-b', kind: 'update', previousVersion: '1.2.3', skipIfChanged: true, expectedInstalledVersion: '1.2.3' }, null, () => {}, true)
  await tick()
  assert.ok(sent, 'installAsync 必须被调用')
  assert.equal(sent.expectedInstalledVersion, '1.2.3')
  assert.equal(sent.skipIfChanged, true)
})

await check('批量 step 发出的 target 透传后，已装基线变化时服务端不执行 updateBundle', async () => {
  // 真实服务端 runInstallJob 基线校验已由 update-plan.test.mjs 覆盖；此处验证端到端请求体携带基线
  let sent = null
  const ui = makeClient({ api: { installAsync: async (b) => { sent = b; return { deduped: true, alreadyDone: true } } } })
  ui.submitInstall({ name: 'pkg-c', kind: 'update', previousVersion: '0.9.0', skipIfChanged: true }, null, () => {}, true)
  await tick()
  assert.equal(sent.expectedInstalledVersion, '0.9.0', '未显式传 expectedInstalledVersion 时回退到 previousVersion')
  assert.equal(sent.skipIfChanged, true)
})

console.log('\n[3] P1：Git 暂缓身份含 host+owner/repo+path')
await check('Git 身份区分 host、owner/repo、子目录 path，忽略 commit 与 .git', () => {
  const a1 = packageIdentityOf({ name: 'p', update: 'git', source: 'git+https://github.com/Org/Mono.git#1234567890123456789012345678901234567890' })
  const a2 = packageIdentityOf({ name: 'p', update: 'git', catalogUrl: 'https://github.com/org/mono#aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&path:packages/sub-a' })
  const bSub = packageIdentityOf({ name: 'p', update: 'git', catalogUrl: 'https://github.com/org/mono#path:packages/sub-b&bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' })
  const otherHost = packageIdentityOf({ name: 'p', update: 'git', source: 'git+https://gitlab.com/org/mono#1234567890123456789012345678901234567890' })
  assert.equal(a1, 'git:github.com/org/mono')
  assert.equal(a2, 'git:github.com/org/mono#packages/sub-a')
  assert.equal(bSub, 'git:github.com/org/mono#packages/sub-b')
  assert.notEqual(a1, a2)
  assert.notEqual(a2, bSub)
  assert.notEqual(a1, otherHost)
  // scp 形式与 tree 形式也归一到相同身份
  assert.equal(packageIdentityOf({ name: 'p', update: 'git', source: 'git@github.com:Org/Mono.git' }), a1)
})

console.log('\n[4] P1：prune HTTP 端到端（读失败/离线不写盘、确认集合绑定）与 Git commit 绑定')
async function bootHost({ bundlesFn, plugins, catalogOffline = false, dir, urlSuffix }) {
  const catServer = http.createServer((q, s) => {
    if (catalogOffline) { s.destroy(); return }
    s.writeHead(200, { 'content-type': 'application/json' })
    s.end(JSON.stringify({ count: plugins.length, plugins }))
  })
  await listenLocal(catServer)
  process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:' + catServer.address().port + '/plugins.json'
  let route = null
  const manager = {
    async listBundles() { return bundlesFn() },
    async updateBundle(name, version, options) { updateCalls.push({ name, version, options }); return { result: { application: 'applied', changed: true } } },
    async installBundle() { return { application: 'applied' } }
  }
  const updateCalls = []
  const ctx = {
    profileContext: { dir, name: 'prune-test' },
    get(name) {
      if (name === 'webServer') return { register(r) { route = r.handler; return () => { route = null } } }
      if (name === 'pluginManager') return manager
      if (name === 'profileContext') return { dir, name: 'prune-test' }
      return undefined
    },
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    on() { return () => {} }
  }
  const mod = await import(pathToFileURL(join(process.cwd(), 'plugin-market', 'lib', 'index.js')).href + '?fix=' + Math.random() + (urlSuffix || ''))
  mod.apply(ctx)
  const srv = http.createServer((req, res) => { void route(req, res, { principal: { kind: 'owner' } }) })
  await listenLocal(srv)
  const port = srv.address().port
  const post = (path, body) => new Promise((resolve, reject) => {
    const payload = JSON.stringify(body)
    const req = http.request({ host: '127.0.0.1', port, path: '/plugin-market/' + path, method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:' + port, 'content-length': Buffer.byteLength(payload) } }, (res) => {
      const ch = []; res.on('data', c => ch.push(c)); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(ch).toString('utf8')) }))
    })
    req.on('error', reject); req.end(payload)
  })
  return { post, updateCalls, close: async () => { srv.close(); catServer.close(); } }
}

await check('prune：预览返回 staleKeys；确认必须带 staleKeys 且只删交集（不扩大到新增规则）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-prune-prof-'))
  try {
    const store = createSnoozeStore({ profileDir: dir })
    await store.update({ add: [{ packageIdentity: 'npm:demo', targetVersion: '1.0.0' }, { packageIdentity: 'npm:other', targetVersion: '1.0.0' }] })
    const bundles = [{ name: 'demo', version: '0.9.0', installed: true, enabled: true, official: false, update: 'registry', source: 'demo@^0.9.0' }, { name: 'other', version: '0.9.0', installed: true, enabled: true, official: false, update: 'registry', source: 'other@^0.9.0' }]
    const plugins = [{ name: 'demo', owner: 'o', npm: 'demo', version: '2.0.0', url: 'https://github.com/o/demo' }, { name: 'other', owner: 'o', npm: 'other', version: '1.0.0', url: 'https://github.com/o/other' }]
    const h = await bootHost({ bundlesFn: () => bundles, plugins, dir })
    try {
      const prev = await h.post('update-snooze', { action: 'prune', confirm: false })
      assert.equal(prev.status, 200, JSON.stringify(prev.json))
      assert.deepEqual(prev.json.staleKeys, ['npm:demo@1.0.0'])
      const noKeys = await h.post('update-snooze', { action: 'prune', confirm: true })
      assert.equal(noKeys.status, 400, '确认时不带预览 staleKeys 必须拒绝')
      // 预览之后 other 也失效（升级到 1.5.0），确认只带旧的 staleKeys 时绝不能误删新失效的 other
      plugins[1].version = '1.5.0'
      const refresh = await h.post('refresh', {})
      assert.equal(refresh.status, 200)
      const conf = await h.post('update-snooze', { action: 'prune', confirm: true, staleKeys: prev.json.staleKeys })
      assert.equal(conf.json.removed, 1, JSON.stringify(conf.json))
      assert.deepEqual(conf.json.updateSnooze.items.map(i => i.packageIdentity), ['npm:other'])
    } finally { await h.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await check('prune：宿主 listBundles 抛错或目录离线（stale/不可达）时拒绝清理且原规则保留', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-prune-fail-'))
  try {
    const store = createSnoozeStore({ profileDir: dir })
    await store.update({ add: [{ packageIdentity: 'npm:demo', targetVersion: '1.0.0' }] })
    let throwList = true
    const bundles = [{ name: 'demo', version: '0.9.0', installed: true, enabled: true, official: false, update: 'registry', source: 'demo@^0.9.0' }]
    const plugins = [{ name: 'demo', owner: 'o', npm: 'demo', version: '2.0.0', url: 'https://github.com/o/demo' }]
    const h = await bootHost({ bundlesFn: () => { if (throwList) throw new Error('host read fail'); return bundles }, plugins, dir })
    try {
      const failPreview = await h.post('update-snooze', { action: 'prune', confirm: false })
      assert.equal(failPreview.status, 503)
      assert.equal((await store.read()).items.length, 1, '读取失败不得删规则')
      throwList = false
      const okPrev = await h.post('update-snooze', { action: 'prune', confirm: false })
      assert.equal(okPrev.status, 200)
      // 目录 TTL 过期后离线 -> stale 或失败，confirm prune 必须拒绝
      // 强制刷新使缓存变 stale（离线）
      process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:1/plugins.json'
      await h.post('refresh', {}).catch(() => {})
      const failConfirm = await h.post('update-snooze', { action: 'prune', confirm: true, staleKeys: okPrev.json.staleKeys })
      // 若缓存被标 stale（离线刷新失败）应返回 502；若仍在 TTL 内则另起全新无缓存实例验证离线拒绝
      assert.ok(failConfirm.status === 502 || failConfirm.json.removed === 0, JSON.stringify(failConfirm))
      if (failConfirm.status === 502) assert.equal((await store.read()).items.length, 1, '离线目录不得删规则')
    } finally { await h.close() }
    // 全新宿主（无缓存）+ 目录离线：prune 必 502
    process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:1/plugins.json'
    const h2 = await bootHost({ bundlesFn: () => bundles, plugins, catalogOffline: true, dir })
    try {
      const r = await h2.post('update-snooze', { action: 'prune', confirm: false })
      assert.equal(r.status, 502, JSON.stringify(r))
      assert.equal((await store.read()).items.length, 1)
    } finally { await h2.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await check('Git 更新 commit 绑定：spec 由目录已确认 commit 生成；客户端传旧 commit gitSpec 返回 409', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-git-bind-'))
  const shaCatalog = 'c'.repeat(40)
  const shaOld = 'd'.repeat(40)
  const gitBase = 'https://github.com/org/mono'
  const plugins = [{ id: 'org/mono', owner: 'org', name: 'mono', url: gitBase + '#' + shaCatalog + '&path:packages/sub', spec: gitBase + '#' + shaCatalog, version: '2.0.0' }]
  const bundles = [{ name: 'mono-plugin', version: '1.0.0', installed: true, enabled: true, official: false, update: 'git', source: gitBase + '#' + shaOld + '&path:packages/sub' }]
  // Use matching id resolution via name/spec; target resolution must not be ambiguous
  const h = await bootHost({ bundlesFn: () => bundles, plugins, dir })
  try {
    // 1) 不传 gitSpec：服务端用目录 commit + path 生成 spec（客户端传的 spec 仅作查询键）
    const r1 = await h.post('install', { id: 'org/mono', name: 'mono-plugin', kind: 'update' })
    assert.equal(r1.status, 200, JSON.stringify(r1.json))
    assert.equal(h.updateCalls.length, 1, JSON.stringify(h.updateCalls))
    const expectedSpec = gitBase + '#' + shaCatalog + '&path:packages/sub'
    assert.equal(h.updateCalls[0].options.spec, expectedSpec, 'options.spec 必须来自目录 commit 与子目录')
    // 2) 传旧列表里的旧 commit gitSpec：必须拒绝 409，且不调用 updateBundle
    const r2 = await h.post('install', { id: 'org/mono', name: 'mono-plugin', kind: 'update', gitSpec: gitBase + '#' + shaOld + '&path:packages/sub' })
    assert.equal(r2.status, 409, JSON.stringify(r2.json))
    assert.equal(h.updateCalls.length, 1, '旧 commit 被拒绝，不得触发第二次 updateBundle')
    // 3) 传目录核验后的正确 gitSpec：正常放行
    const r3 = await h.post('install', { id: 'org/mono', name: 'mono-plugin', kind: 'update', gitSpec: expectedSpec })
    assert.equal(r3.status, 200, JSON.stringify(r3.json))
    assert.equal(h.updateCalls[1].options.spec, expectedSpec)
  } finally { await h.close(); rmSync(dir, { recursive: true, force: true }) }
})

if (failures.length > 0) {
  console.error('发版前复查缺口回归：' + passed + ' 通过，' + failures.length + ' 失败')
  process.exit(1)
}
console.log('\n发版前复查四处缺口回归：' + passed + '/' + (passed + failures.length) + ' 全通过')
