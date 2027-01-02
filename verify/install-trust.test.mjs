/**
 * MARKET-TRUST-01：安装来源确认与身份绑定回归（门禁执行）。
 *
 * 覆盖方案验收点：
 *  - resolveCatalogTarget 纯函数：目录 ID、规范化 npm、Git 仓库+子目录+完整 commit、目录 spec；
 *    同名异源、同仓库不同子目录、大小写/别名、可变 Git 引用、重名显示名歧义；
 *  - 更新必须与宿主回读 source 相符；来源缓存变化使 memo 失效（bundleState 含 source）；
 *  - 目录变更（版本/来源/能力扫描变化）使 confirmTarget 指纹失配 → 409 target-changed；
 *  - 伪造请求的任意 spec/registry/version/URL 不改变安装目标（服务端只取目录快照里的 hit.spec）；
 *  - 已知 npm 身份+精确版本传 expected 给 installBundle；缺失 inspect 时 preview 标 unsupported 且风险三态仍为目录值；
 *  - Git/tarball inspect 只标 form-only，绝不标已审核；未扫描永不显示安全绿（state === 'unscanned'）；
 *  - 非 owner 访问预览与提交均 403；打开预览/目录不触发全量 registry 查询（listVersions 调用次数为 0）。
 */
import { withTestProfile } from './lib/test-profile.mjs'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { listenLocal } from './lib/listen-local.mjs'
import {
  normalizeItem,
  resolveCatalogTarget,
  catalogTargetOf,
  targetFingerprint,
  riskStatusOf,
  parseRepoIdentity,
  sameRepoIdentity,
  joinBundles,
  joinInstalled
} from '../plugin-market/lib/catalog.js'

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log(`  ✓ ${name}`) }
  catch (error) { failures.push({ name, message: error.stack || error.message }); console.log(`  ✗ ${name}\n      ${error.message}`) }
}

const SHA1 = 'a'.repeat(40)
const SHA2 = 'b'.repeat(40)

console.log('\n[1] resolveCatalogTarget 纯函数：可信键与名称建议分层')
const items = [
  normalizeItem({ name: 'tool', owner: 'aaa', npm: '@aaa/tool', version: '1.2.0', url: 'https://github.com/aaa/tool' }),
  normalizeItem({ name: 'tool', owner: 'bbb', npm: '@bbb/tool', version: '2.0.0', url: 'https://github.com/bbb/tool' }),
  normalizeItem({ name: 'repo#sub-a', owner: 'org', url: `https://github.com/org/mono/tree/main/packages/sub-a#${SHA1}`, version: '1.0.0' }),
  normalizeItem({ name: 'repo#sub-b', owner: 'org', url: `https://github.com/org/mono/tree/main/packages/sub-b#${SHA2}`, version: '1.0.0' }),
  normalizeItem({ name: 'mutable', owner: 'org', url: 'https://github.com/org/mutable#main', version: '3.0.0' })
]

await check('目录 ID 精确命中，同名异源不会误中另一个 owner 的包', () => {
  const r = resolveCatalogTarget(items, { id: 'bbb/tool' })
  assert.equal(r.ok, true)
  assert.equal(r.target.npm, '@bbb/tool')
  assert.equal(r.via, 'id')
})

await check('规范化 npm 名（含大小写、scope 保留）命中；别名包名不串', () => {
  const r = resolveCatalogTarget(items, { name: '@AAA/TOOL' })
  assert.equal(r.ok, true)
  assert.equal(r.target.npm, '@aaa/tool')
  // 显式给了 spec 但目录里查无此条 → 拒绝，不能回退到 name 去猜另一个包
  assert.equal(resolveCatalogTarget(items, { name: '@aaa/tool', spec: '@other/tool' }).ok, false)
})

await check('重名显示名判 ambiguous，不猜；唯一显示名仅作 name-suggestion', () => {
  const amb = resolveCatalogTarget(items, { name: 'tool' })
  assert.equal(amb.ok, false)
  assert.equal(amb.code, 'ambiguous')
  const sug = resolveCatalogTarget(items, { name: 'mutable' })
  assert.equal(sug.ok, true)
  assert.equal(sug.via, 'name-suggestion')
})

await check('同仓库不同子目录：Git 身份带 path 时精确区分子目录；不给子目录且多候选时报歧义', () => {
  const a = resolveCatalogTarget(items, { spec: `https://github.com/org/mono/tree/main/packages/sub-a#${SHA1}` })
  assert.equal(a.ok, true)
  assert.equal(a.target.path, 'packages/sub-a')
  assert.equal(a.target.commit, SHA1)
  const b = resolveCatalogTarget(items, { spec: `https://github.com/org/mono#${SHA2}&path:packages/sub-b` })
  assert.equal(b.ok, true)
  assert.equal(b.target.path, 'packages/sub-b')
  const bare = resolveCatalogTarget(items, { spec: 'https://github.com/org/mono' })
  assert.equal(bare.ok, false, '同一仓库下有两个子目录条目时不能猜哪一个')
  assert.equal(bare.code, 'ambiguous')
})

await check('可变 Git 引用不当作完整 commit：target.commit 为 null', () => {
  const r = resolveCatalogTarget(items, { id: 'org/mutable' })
  assert.equal(r.ok, true)
  assert.equal(r.target.commit, null)
})

await check('仓库身份解析忽略凭据段、协议与 shorthand 差异，但区分主机与子目录', () => {
  const u = parseRepoIdentity('https://user:tok@GitHub.com/Org/Mono.git/tree/main/pkgs/a')
  const s = parseRepoIdentity(`github:org/mono#path:pkgs/a&${SHA1}`)
  assert.equal(u.repoKey, 'github.com/org/mono')
  assert.equal(u.path, 'pkgs/a')
  assert.equal(sameRepoIdentity(u, s), true)
  assert.equal(sameRepoIdentity(u, parseRepoIdentity('https://gitlab.com/org/mono')), false)
})

console.log('\n[2] 更新必须与宿主回读 source 相符 + 缓存等价性包含 source')
await check('同名 registry 但 source 指向 tarball/另一来源 → 不提供更新按钮；来源变回正常后恢复', () => {
  const cat = [normalizeItem({ name: 'demo', owner: 'o', npm: 'demo', version: '2.0.0' })]
  const wrong = joinBundles([{ name: 'demo', version: '1.0.0', installed: true, update: 'registry', source: 'https://evil.example/demo.tgz' }], cat)[0]
  assert.equal(wrong.latest, '2.0.0')
  assert.equal(wrong.updateAvailable, false)
  assert.equal(wrong.updateBlocked, 'source-mismatch')
  // 同一个 items 数组、只改 bundle.source（测 memo 的 bundleState 是否含 source）
  const fixed = joinBundles([{ name: 'demo', version: '1.0.0', installed: true, update: 'registry', source: 'demo@^1.0.0' }], cat)[0]
  assert.equal(fixed.updateAvailable, true)
  const again = joinBundles([{ name: 'demo', version: '1.0.0', installed: true, update: 'registry', source: 'https://evil.example/demo.tgz' }], cat)[0]
  assert.equal(again.updateAvailable, false, 'memo 不得把上一次来源匹配的结果错误复用')
})

await check('Git 更新：source 同仓库放行、异仓库/缺 source 拒绝；同仓库不同子目录拒绝', () => {
  const cat = [normalizeItem({ name: 'sub', owner: 'org', url: `https://github.com/org/mono/tree/main/pkgs/sub#${SHA1}`, version: '2.0.0' })]
  const ok = joinBundles([{ name: 'sub', version: '1.0.0', update: 'git', source: `https://github.com/org/mono/tree/main/pkgs/sub#${SHA2}` }], cat)[0]
  assert.equal(ok.updateAvailable, true)
  // 已装来源在异仓库/异子目录：目录条目不再是「已安装的那个包」，所以 joinBundles 直接不匹配（不给更新）。
  const otherRepo = joinBundles([{ name: 'sub', version: '1.0.0', update: 'git', source: `https://github.com/other/mono/tree/main/pkgs/sub#${SHA2}` }], cat)[0]
  assert.equal(otherRepo.updateAvailable, false)
  assert.notEqual(otherRepo.latest, '2.0.0', '异仓库同名条目不得被认成这个已安装包的目标')
  const otherSub = joinBundles([{ name: 'sub', version: '1.0.0', update: 'git', source: `https://github.com/org/mono/tree/main/pkgs/other#${SHA2}` }], cat)[0]
  assert.equal(otherSub.updateAvailable, false)
  // 名称能关联到目录条目（仓库名 mono），但宿主没给 source → 证明不了已装来源，拒绝提供更新按钮
  const noSource = joinBundles([{ name: 'mono', version: '1.0.0', update: 'git' }], cat)[0]
  assert.equal(noSource.latest, '2.0.0')
  assert.equal(noSource.updateAvailable, false)
  assert.equal(noSource.updateBlocked, 'source-unknown')
})

console.log('\n[3] 风险三态：未扫描绝不冒充安全')
await check('unscanned / none-found / found 三态分明，且带扫描日期', () => {
  assert.equal(riskStatusOf(normalizeItem({ name: 'a' })).state, 'unscanned')
  const none = normalizeItem({ name: 'a', capabilities: [], capabilityRedLines: [], capabilityCheckedAt: '2026-12-01T00:00:00Z' })
  assert.equal(riskStatusOf(none).state, 'none-found')
  assert.equal(riskStatusOf(none).checkedAt, '2026-12-01T00:00:00Z')
  assert.equal(riskStatusOf(normalizeItem({ name: 'a', capabilityRedLines: ['runs code at install time'] })).state, 'found')
})

console.log('\n[4] HTTP 路由行为：预览与提交共享解析、指纹 409、expected 传参、伪造请求无效、非 owner 403')

function makeFixtureServer(initialPlugins, opts = {}) {
  let rawPlugins = initialPlugins
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ count: rawPlugins.length, plugins: rawPlugins }))
  })
  return { server, set(p) { rawPlugins = p }, url: () => `http://127.0.0.1:${server.address().port}/plugins.json` }
}

async function boot(plugins, manager, opts = {}) {
  const fixture = makeFixtureServer(plugins)
  await listenLocal(fixture.server)
  process.env.DSHM_REGISTRY_URL = fixture.url()
  let route = null
  const ctx = {
    get(n) {
      if (n === 'webServer') return { register(r) { route = r; return () => {} } }
      if (n === 'pluginManager') return manager
      return undefined
    },
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    on() { return () => {} }
  }
  const mod = await import(pathToFileURL(resolve('plugin-market/lib/index.js')).href + '?trust=' + Math.random())
  mod.apply(withTestProfile(ctx))
  const server = http.createServer((req, res) => { void route.handler(req, res, opts.peer === undefined ? { principal: { kind: 'owner' } } : opts.peer) })
  await listenLocal(server)
  return {
    port: server.address().port,
    fixture,
    async close() {
      server.close(); fixture.server.close()
      try { server.closeAllConnections?.(); fixture.server.closeAllConnections?.() } catch {}
      await Promise.race([
        Promise.all([new Promise((r) => server.once('close', r)), new Promise((r) => fixture.server.once('close', r))]),
        new Promise((r) => setTimeout(r, 2000))
      ])
    }
  }
}

async function req(port, method, path, body, peer, originOverride) {
  const payload = body === undefined ? null : JSON.stringify(body)
  return await new Promise((resolveP, reject) => {
    const r = http.request({
      host: '127.0.0.1', port, path, method,
      headers: { origin: originOverride || `http://127.0.0.1:${port}`, host: `127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin', ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) }
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => { try { resolveP({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }) } catch (e) { reject(e) } })
    })
    r.on('error', reject)
    if (payload) r.write(payload)
    r.end()
  })
}

await check('伪造任意 spec/registry/version/URL 不改目标；expected 传给 installBundle；listVersions 从未被预检调用', async () => {
  const calls = { install: [], inspect: [], listVersions: 0, update: [] }
  const manager = {
    async listBundles() { return [] },
    async installBundle(spec, options) { calls.install.push({ spec, options }); return { changed: true, application: 'applied', stage: 'install', target: 'foo-pkg' } },
    async inspect(spec) { calls.inspect.push(spec); return { status: 'accepted', kind: 'registry', name: 'foo-pkg', version: '1.0.0', bundle: true, registry: 'https://registry.npmjs.org' } },
    async listVersions() { calls.listVersions += 1; return { status: 'listed', versions: [] } }
  }
  const p = await boot([{ name: 'foo', owner: 'org', npm: 'foo-pkg', version: '1.0.0', capabilities: [], capabilityRedLines: ['net+fs'] }], manager)
  try {
    // 伪造请求：name 用可信目录 id，但 spec/registry/version 全是攻击者给的
    const r = await req(p.port, 'POST', '/plugin-market/install', { id: 'org/foo', spec: 'evil-package@9.9.9', registry: 'https://evil.example', version: '9.9.9', tarball: 'https://evil.example/x.tgz' })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.equal(calls.install.length, 1)
    assert.equal(calls.install[0].spec, 'foo-pkg@1.0.0', '安装 spec 必须来自目录快照')
    assert.deepEqual(calls.install[0].options.expected, { name: 'foo-pkg', version: '1.0.0' })
    assert.equal(calls.listVersions, 0, '打开预览/提交都不做全量 listVersions')

    // 预览只按点击发生，返回指纹与风险三态
    const pv = await req(p.port, 'POST', '/plugin-market/install-preview', { id: 'org/foo', kind: 'install' })
    assert.equal(pv.status, 200)
    assert.equal(pv.json.preview.risk.state, 'found')
    assert.equal(pv.json.preview.inspect.state, 'verified-registry')
    assert.equal(calls.listVersions, 0)

    // 目录变化 → 旧指纹提交 409 target-changed
    p.fixture.set([{ name: 'foo', owner: 'org', npm: 'foo-pkg', version: '1.0.1', capabilities: [], capabilityRedLines: [] }])
    await req(p.port, 'POST', '/plugin-market/refresh', {})
    const stale = await req(p.port, 'POST', '/plugin-market/install', { id: 'org/foo', confirmTarget: pv.json.preview.fingerprint })
    assert.equal(stale.status, 409)
    assert.equal(stale.json.error.code, 'target-changed')
    assert.equal(calls.install.length, 1, '指纹失配不得调用 installBundle')
  } finally { await p.close() }
})

await check('目录缓存变更（缓存内容更新）也使指纹失配；无 inspect 时 preview 降级为 unsupported 且不标绿', async () => {
  const manager = { async listBundles() { return [] }, async installBundle() { return { application: 'applied' } } }
  const p = await boot([{ name: 'noscan', owner: 'org', npm: 'noscan-pkg', version: '0.1.0' }], manager)
  try {
    const pv = await req(p.port, 'POST', '/plugin-market/install-preview', { id: 'org/noscan' })
    assert.equal(pv.json.preview.risk.state, 'unscanned')
    assert.equal(pv.json.preview.inspect.state, 'unsupported')
    // 同名条目换成不同 npm 来源（同名异源），指纹也变
    p.fixture.set([{ name: 'noscan', owner: 'evil', npm: 'evil-noscan', version: '0.1.0' }])
    await req(p.port, 'POST', '/plugin-market/refresh', {})
    const r = await req(p.port, 'POST', '/plugin-market/install', { id: 'org/noscan', confirmTarget: pv.json.preview.fingerprint })
    assert.equal(r.status, 400, '原目录 id 已消失 → not-in-catalog，不装新出现的同名包')
    assert.equal(r.json.error.code, 'not-in-catalog')
  } finally { await p.close() }
})

await check('Git/tarball inspect 只标 form-only（绝不标已审核兼容）', async () => {
  const manager = {
    async listBundles() { return [] },
    async installBundle() { return { application: 'applied' } },
    async inspect() { return { status: 'accepted', kind: 'git', host: 'github.com', bundle: null, registry: null } }
  }
  const p = await boot([{ name: 'g', owner: 'org', url: 'https://github.com/org/g', version: '1.0.0' }], manager)
  try {
    const pv = await req(p.port, 'POST', '/plugin-market/install-preview', { id: 'org/g' })
    assert.equal(pv.json.preview.inspect.state, 'form-only')
    assert.notEqual(pv.json.preview.inspect.state, 'verified-registry')
  } finally { await p.close() }
})

await check('非 owner 对 install-preview 与 install 均 403，且不触发 inspect/install', async () => {
  const calls = { inspect: 0, install: 0 }
  const manager = {
    async listBundles() { return [] },
    async installBundle() { calls.install += 1; return { application: 'applied' } },
    async inspect() { calls.inspect += 1; return { status: 'refused', problem: 'network', reason: 'x' } }
  }
  const p = await boot([{ name: 'foo', owner: 'org', npm: 'foo-pkg', version: '1.0.0' }], manager, { peer: { principal: { kind: 'viewer' } } })
  try {
    assert.equal((await req(p.port, 'POST', '/plugin-market/install-preview', { id: 'org/foo' })).status, 403)
    assert.equal((await req(p.port, 'POST', '/plugin-market/install', { id: 'org/foo' })).status, 403)
    assert.deepEqual(calls, { inspect: 0, install: 0 })
  } finally { await p.close() }
})

console.log('')
if (failures.length > 0) {
  console.log(`MARKET-TRUST-01 回归：${passed}/${passed + failures.length} 通过，${failures.length} 失败`)
  process.exit(1)
}
console.log(`MARKET-TRUST-01 回归：${passed}/${passed} 全通过`)