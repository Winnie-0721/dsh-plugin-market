/** MARKET-EXPORT-01：插件清单导出与只读导入比对回归 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { listenLocal } from './lib/listen-local.mjs'
import { classifyPortableSource, buildManifest, parseManifestInput, compareManifest } from '../plugin-market/lib/inventory-manifest.js'

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log('  ✓ ' + name) }
  catch (e) { failures.push({ name, message: e.stack || e.message }); console.log('  ✗ ' + name + '\n      ' + e.message) }
}
const tmpRoot = mkdtempSync(join(tmpdir(), 'dsh-export-test-'))
process.on('exit', () => { try { rmSync(tmpRoot, { recursive: true, force: true }) } catch {} })

console.log('\n[1] 来源脱敏：file/link/凭据/查询参数/内网 IP/绝对路径一律不可移植且不泄漏')
await check('private/local/credential sources 均标 portable=false，导出 JSON 不含本机路径、token、私有域名', () => {
  const cases = [
    { name: 'local1', installed: true, version: '1.0.0', source: 'link:C:\\Users\\secret\\my-plugin', availability: 'profile' },
    { name: 'local2', installed: true, version: '1.0.0', source: 'file:./local-folder', availability: 'profile' },
    { name: 'tok', installed: true, version: '1.0.0', source: 'https://user:ghp_secret_token@github.com/org/repo.git', availability: 'profile' },
    { name: 'query', installed: true, source: 'https://github.com/org/repo?token=secret', availability: 'profile' },
    { name: 'privgit', installed: true, source: 'https://git.internal.company.com/team/private-pkg', availability: 'profile' }
  ]
  for (const b of cases) {
    const r = classifyPortableSource(b)
    assert.equal(r.portable, false, b.name + ' 应不可移植')
    assert.equal(r.source, null)
  }
  const m = buildManifest(cases, '0.4.1-alpha.1')
  const text = JSON.stringify(m)
  for (const bad of ['Users', 'secret', 'ghp_', 'token=', 'internal.company', 'C:\\', 'private-pkg']) {
    assert.ok(!text.includes(bad), '导出 JSON 泄漏了敏感串 ' + bad)
  }
  assert.ok(m.packages.every((p) => p.portable === false))
})

await check('可公开来源：registry 包输出 npm 规范化名；GitHub 输出 https 仓库地址（去 .git）', () => {
  const r1 = classifyPortableSource({ name: 'foo', installed: true, source: 'foo@^1.0.0', update: 'registry' })
  assert.deepEqual(r1.source, { kind: 'npm', value: 'foo' })
  const r2 = classifyPortableSource({ name: '@scope/bar', installed: true, source: 'https://github.com/Org/Repo.git#aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', update: 'git' })
  assert.equal(r2.portable, true)
  assert.equal(r2.source.value, 'https://github.com/Org/Repo#aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
})

console.log('\n[2] 导入校验：恶意/超限/重复/不支持 schema 被拒绝或明确归类')
await check('非法 JSON、不支持 schemaVersion、过大、条目超上限、包名注入（路径/URL）被拒；重复项去重并记录', () => {
  assert.equal(parseManifestInput('{bad json').ok, false)
  assert.equal(parseManifestInput('[').ok, false)
  assert.equal(parseManifestInput({ schemaVersion: 99, kind: 'dsh-market-manifest', packages: [] }).code, 'unsupported-schema')
  assert.equal(parseManifestInput({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [] }).ok, true)
  assert.equal(parseManifestInput('x'.repeat(300 * 1024)).code, 'too-large')
  assert.equal(parseManifestInput({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: Array.from({ length: 1001 }, (_, i) => ({ name: 'p' + i })) }).code, 'too-large')
  assert.equal(parseManifestInput({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [{ name: 'evil/../../passwd' }] }).code, 'invalid-entry')
  const dup = parseManifestInput({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [
    { name: 'Foo', version: '1.0.0', portable: true, source: { kind: 'npm', value: 'foo' } },
    { name: 'foo', version: '2.0.0', portable: true, source: { kind: 'npm', value: 'foo' } }
  ] })
  assert.equal(dup.ok, true)
  assert.equal(dup.manifest.packages.length, 1)
  assert.deepEqual(dup.duplicates, ['foo'])
})

await check('只比较实际已装包，区分 npm、本地链接、Git 仓库和同仓子目录', () => {
  const demo = { name: 'demo', version: '1.0.0', installed: true, source: 'demo@^1.0.0' }
  const git = { ...demo, source: 'demo@git+https://github.com/org/repo.git#path:pkg/a' }
  const npmDoc = buildManifest([demo])
  const gitDoc = parseManifestInput(buildManifest([git])).manifest
  assert.equal(gitDoc.packages[0].source.value, 'https://github.com/org/repo#path:pkg/a')
  assert.equal(compareManifest(npmDoc, [{ ...demo, installed: false }], []).summary.missingUnknown, 1)
  for (const source of [git.source, 'demo@link:./test', 'demo@file:./test']) {
    assert.equal(compareManifest(npmDoc, [{ ...demo, source }], []).summary.sourceConflict, 1)
  }
  assert.equal(compareManifest(gitDoc, [demo], []).summary.sourceConflict, 1)
  assert.equal(compareManifest(gitDoc, [git], []).summary.alreadyInstalled, 1)
  const other = 'https://github.com/org/repo#path:pkg/b'
  assert.equal(compareManifest(gitDoc, [{ ...demo, source: other }], []).summary.sourceConflict, 1)
  assert.equal(compareManifest(gitDoc, [], [{ url: other, spec: other }]).summary.missingUnknown, 1)
  for (const source of ['demo@link:./test', 'demo@file:./test', 'git+https://github.com/org/repo?x=1', 'git+https://user:pass@github.com/org/repo']) {
    assert.equal(classifyPortableSource({ ...demo, source }).portable, false)
  }
  for (const value of ['https://private.example/org/demo', 'https://user:pass@github.com/org/repo', 'another-name']) {
    const source = { kind: value.startsWith('https:') ? 'git' : 'npm', value }
    const doc = parseManifestInput({ ...npmDoc, packages: [{ ...npmDoc.packages[0], source }] })
    assert.equal(doc.manifest.packages[0].portable, false)
  }
})

console.log('\n[3] 源 A 导出 → 临时 profile B 导入比对 + 无网络拉取/无文件写入/非 owner 拒绝')
async function bootHost(profileName, bundles, catalogItems) {
  const profDir = join(tmpRoot, profileName)
  mkdirSync(profDir, { recursive: true })
  writeFileSync(join(profDir, 'package.json'), '{"name":"test","dsh":{"profile":{"bundles":[]}}}\n', 'utf8')
  writeFileSync(join(profDir, 'cordis.patch.yml'), '[]\n', 'utf8')
  const beforeHash = readFileSync(join(profDir, 'package.json'), 'utf8') + readFileSync(join(profDir, 'cordis.patch.yml'), 'utf8')
  const plugins = catalogItems.map((x) => ({ name: x.name, owner: x.owner || 'org', npm: x.npm || null, url: x.url || null, version: x.version }))
  const catSrv = http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify({ count: plugins.length, plugins })) })
  await listenLocal(catSrv)
  process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:' + catSrv.address().port + '/plugins.json'
  const writes = { install: 0, remove: 0, toggle: 0 }
  const manager = {
    async listBundles() { return bundles.map((b) => ({ ...b })) },
    async installBundle() { writes.install += 1 },
    async removeBundle() { writes.remove += 1 },
    async setBundleEnabled() { writes.toggle += 1 }
  }
  let route = null, peer = { principal: { kind: 'owner' } }
  const ctx = {
    get(n) { if (n === 'webServer') return { register(r) { route = r; return () => {} } }; if (n === 'pluginManager') return manager; if (n === 'profileContext') return { name: profileName, dir: profDir, version: '0.4.1-alpha.1' }; return undefined },
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} }, on() { return () => {} }
  }
  const mod = await import(pathToFileURL(join(process.cwd(), 'plugin-market/lib/index.js')).href + '?exp=' + Math.random())
  mod.apply(ctx)
  const srv = http.createServer((q, s) => { void route.handler(q, s, peer) })
  await listenLocal(srv)
  const base = 'http://127.0.0.1:' + srv.address().port
  return {
    profDir, writes,
    setPeer(p) { peer = p },
    async get(p) { const r = await fetch(base + '/plugin-market/' + p); return { status: r.status, json: await r.json() } },
    async post(p, b) { const r = await fetch(base + '/plugin-market/' + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(b) }); const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch {} return { status: r.status, json: j } },
    filesUnchanged() { return (readFileSync(join(profDir, 'package.json'), 'utf8') + readFileSync(join(profDir, 'cordis.patch.yml'), 'utf8')) === beforeHash },
    async close() {
      const a = new Promise((r) => srv.once('close', r)), b2 = new Promise((r) => catSrv.once('close', r))
      try { srv.closeAllConnections?.(); catSrv.closeAllConnections?.() } catch {}
      srv.close(); catSrv.close()
      await Promise.race([Promise.all([a, b2]), new Promise((r) => setTimeout(r, 1500))])
    }
  }
}

await check('A 导出 6 个插件（含 local 不可移植） → B 导入精确分成 6 类；全程零安装/零卸载/零文件改动', async () => {
  const bundlesA = [
    { name: 'same-pkg', version: '1.0.0', installed: true, enabled: true, source: 'same-pkg@^1.0.0', update: 'registry', availability: 'profile' },
    { name: 'diff-pkg', version: '1.0.0', installed: true, enabled: true, source: 'diff-pkg@^1.0.0', update: 'registry', availability: 'profile' },
    { name: 'missing-catalog-pkg', version: '2.0.0', installed: true, enabled: true, source: 'missing-catalog-pkg@^2.0.0', update: 'registry', availability: 'profile' },
    { name: 'unknown-pkg', version: '0.5.0', installed: true, enabled: true, source: 'unknown-pkg@^0.5.0', update: 'registry', availability: 'profile' },
    { name: 'conflict-pkg', version: '1.0.0', installed: true, enabled: true, source: 'https://github.com/org-a/repo', update: 'git', availability: 'profile' },
    { name: 'local-link', version: '1.0.0', installed: true, enabled: true, source: 'link:C:\\private\\link', update: null, availability: 'profile' }
  ]
  const a = await bootHost('profA-exp', bundlesA, [])
  let exported
  try {
    exported = (await a.get('export-manifest')).json.manifest
    assert.equal(exported.schemaVersion, 1)
    assert.equal(exported.packages.length, 6)
  } finally { await a.close() }
  // Profile B：已装 same-pkg@1.0.0、diff-pkg@0.9.0、conflict-pkg 来自另一个仓库
  const bundlesB = [
    { name: 'same-pkg', version: '1.0.0', installed: true, enabled: true, source: 'same-pkg@^1.0.0', update: 'registry', availability: 'profile' },
    { name: 'diff-pkg', version: '0.9.0', installed: true, enabled: true, source: 'diff-pkg@^0.9.0', update: 'registry', availability: 'profile' },
    { name: 'conflict-pkg', version: '1.0.0', installed: true, enabled: true, source: 'https://github.com/org-b/different-repo', update: 'git', availability: 'profile' }
  ]
  const catB = [{ name: 'missing-catalog-pkg', npm: 'missing-catalog-pkg', version: '2.1.0' }]
  const b = await bootHost('profB-exp', bundlesB, catB)
  try {
    await b.get('installed') // warm catalog
    // 非 owner 读取导出与写入比对均拒绝
    b.setPeer({ principal: { kind: 'guest' } })
    assert.equal((await b.get('export-manifest')).status, 403)
    assert.equal((await b.post('compare-manifest', { manifest: exported })).status, 403)
    b.setPeer({ principal: { kind: 'owner' } })
    const r = await b.post('compare-manifest', { manifest: exported })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    const c = r.json.comparison
    assert.deepEqual(c.alreadyInstalled.map((x) => x.name), ['same-pkg'])
    assert.deepEqual(c.versionDifferent.map((x) => x.name), ['diff-pkg'])
    assert.deepEqual(c.missingCatalogMatched.map((x) => x.name), ['missing-catalog-pkg'])
    assert.deepEqual(c.missingUnknown.map((x) => x.name), ['unknown-pkg'])
    assert.deepEqual(c.sourceConflict.map((x) => x.name), ['conflict-pkg'])
    assert.deepEqual(c.unportable.map((x) => x.name), ['local-link'])
    assert.deepEqual(b.writes, { install: 0, remove: 0, toggle: 0 })
    assert.equal(b.filesUnchanged(), true, '导入比对不得修改 profile package.json 或 cordis.patch.yml')
    // 超过 64 KiB 请求体直接被拒
    const huge = await b.post('compare-manifest', { manifest: JSON.stringify(exported) + ' '.repeat(70000) })
    assert.ok(huge.status >= 400)
  } finally { await b.close() }
})

console.log('')
if (failures.length > 0) { console.log('MARKET-EXPORT-01 回归：' + passed + '/' + (passed + failures.length) + ' 通过'); process.exit(1) }
console.log('MARKET-EXPORT-01 回归：' + passed + '/' + passed + ' 全通过')