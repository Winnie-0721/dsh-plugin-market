/** MARKET-HEALTH-01：体检分类、摘要持久化与脱敏、非 owner、不自动修复回归 */
import { withTestProfile } from './lib/test-profile.mjs'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { listenLocal } from './lib/listen-local.mjs'
import { evaluateHealth, createOpSummaryStore, cleanSummaryEntry, SUMMARY_MAX_ITEMS, SUMMARY_MAX_AGE_MS } from '../plugin-market/lib/health.js'

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log('  ✓ ' + name) }
  catch (e) { failures.push({ name, message: e.stack || e.message }); console.log('  ✗ ' + name + '\n      ' + e.message) }
}
const tmpRoot = mkdtempSync(join(tmpdir(), 'dsh-health-test-'))
process.on('exit', () => { try { rmSync(tmpRoot, { recursive: true, force: true }) } catch {} })

console.log('\n[1] 体检分类矩阵（evaluateHealth 纯函数）')
await check('断网（目录不可用）标 info 提示且不判全绿为「安装故障」；宿主读取失败 verdict=unknown 绝不全绿', () => {
  const off = evaluateHealth({ managerAvailable: true, bundles: [], plugins: [], catalog: { available: false } })
  assert.ok(off.findings.some((f) => f.code === 'catalog-unavailable'))
  const down = evaluateHealth({ managerAvailable: false, bundlesError: true })
  assert.equal(down.verdict, 'unknown', '读取失败绝不给 ok')
})

await check('正常包与停用的包不列为故障；官方受保护包不列为故障', () => {
  const r = evaluateHealth({
    managerAvailable: true,
    bundles: [
      { name: 'good', installed: true, enabled: true, availability: 'profile', official: false, rows: [{ rowId: 'r1', entryId: 'good-row' }] },
      { name: 'disabled-ok', installed: true, enabled: false, availability: 'profile', official: false, rows: [{ rowId: 'r2', entryId: 'dis-row' }] },
      { name: 'official-pkg', installed: true, enabled: false, availability: 'installation', official: true }
    ],
    plugins: [{ entryId: 'good-row', fiberPhase: 'active' }, { entryId: 'dis-row', fiberPhase: null }]
  })
  assert.equal(r.verdict, 'ok', JSON.stringify(r.findings))
  assert.equal(r.findings.length, 0)
})

await check('坏包（error / availability=missing）、fiberPhase=failed、启用但未运行、待重启、回装失败 均正确分类', () => {
  const r = evaluateHealth({
    managerAvailable: true,
    bundles: [
      { name: 'restore-err', installed: true, availability: 'profile', version: '1.0.0' },
      { name: 'broken-pkg', installed: true, enabled: true, availability: 'profile', error: { code: 'operation-error', diagnostic: 'patch missing' } },
      { name: 'missing-pkg', installed: true, enabled: true, availability: 'missing' },
      { name: 'failed-fiber', installed: true, enabled: true, availability: 'profile', rows: [{ rowId: 'rf', entryId: 'failed-e' }] },
      { name: 'idle-enabled', installed: true, enabled: true, availability: 'profile', rows: [{ rowId: 'ri', entryId: 'idle-e' }] },
      { name: 'pending-pkg', installed: true, enabled: true, availability: 'profile', rows: [{ rowId: 'rp', entryId: 'pend-e' }] }
    ],
    plugins: [{ entryId: 'failed-e', fiberPhase: 'failed' }, { entryId: 'idle-e', fiberPhase: 'pending' }, { entryId: 'pend-e', fiberPhase: null }],
    pendingRestart: ['pending-pkg'],
    recentOps: [{ at: Date.now(), kind: 'update', packageName: 'restore-err', version: '2.0.0', code: 'restore-failed' }]
  })
  const codes = r.findings.map((f) => f.code)
  for (const c of ['bundle-load-error', 'plugin-fiber-failed', 'enabled-but-not-running', 'pending-restart', 'restore-failed']) {
    assert.ok(codes.includes(c), '缺少分类 ' + c + '，实得 ' + codes.join(','))
  }
  assert.equal(r.verdict, 'issues')
  assert.ok(r.findings.every((f) => f.fixableHere === false), '体检绝不自动修复')
})

await check('近期操作按当前已安装包去重，恢复、卸载、无关包及版本已吻合不再报错', () => {
  const bundles = ['demo-pkg', 'warn', 'recovered', 'matched', 'removed', 'protected'].map(name => ({
    name, installed: name !== 'removed', official: name === 'protected', availability: 'profile', version: 'v1.0.0'
  }))
  const failure = (packageName, code = 'restore-failed') => ({ kind: 'update', packageName, version: '2.0.0', code })
  const recentOps = [
    failure('DEMO-pkg'), failure('demo-pkg'), failure('warn', 'version-mismatch'), failure('warn', 'version-mismatch'),
    { ...failure('recovered', 'ok'), kind: 'install' }, failure('recovered'),
    { ...failure('matched', 'version-mismatch'), version: '1.0.0' },
    failure('gone'), failure('removed'), failure('protected')
  ]
  const { findings } = evaluateHealth({ bundles, recentOps })
  assert.deepEqual(findings.map(f => [f.package, f.code]), [['demo-pkg', 'restore-failed'], ['warn', 'update-unverified']])
  assert.ok(findings.every(f => !f.suggestion.includes('dsh plugin add')))
  assert.equal(evaluateHealth({ bundles: [], recentOps }).verdict, 'ok')
  assert.equal(evaluateHealth({ bundlesError: true, recentOps }).verdict, 'unknown')
})

console.log('\n[2] 摘要持久化（上限 50、30 天、脱敏无路径/凭据/查询参数/原始 log）')
await check('拒绝含路径、URL、token、原始 log 的脏字段；超限 50 条截断；超 30 天丢弃；损坏 JSON 安全退化', () => {
  assert.equal(cleanSummaryEntry({ at: Date.now(), kind: 'install', packageName: 'C:\\Users\\secret\\app', code: 'ok' }), null)
  assert.equal(cleanSummaryEntry({ at: Date.now(), kind: 'install', packageName: 'https://evil.example/x?token=1', code: 'ok' }), null)
  assert.equal(cleanSummaryEntry({ at: Date.now(), kind: 'install', packageName: 'npm good', code: 'ok' }), null)
  const ok = cleanSummaryEntry({ at: Date.now(), kind: 'update', packageName: '@Scope/Pkg', version: 'v1.2.3', code: 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456' })
  assert.deepEqual(ok.version, '1.2.3')
  assert.equal(ok.packageName, '@scope/pkg')
  assert.equal(ok.code, 'unknown', 'token 形状的 code 绝不落盘')
  // 时间窗口：31 天前被过滤
  const now = Date.now()
  const items = Array.from({ length: 60 }, (_, i) => ({ at: now - i * 1000, kind: 'install', packageName: 'pkg' + i, version: '1.0.0', code: 'ok' }))
  const s = createOpSummaryStore({ filePath: join(tmpRoot, 'sum.json'), now: () => now })
  writeFileSync(s.filePath, JSON.stringify({ schemaVersion: 1, items }), 'utf8')
  return s.read().then((d) => {
    assert.equal(d.items.length, SUMMARY_MAX_ITEMS)
    const oldFile = { schemaVersion: 1, items: [{ at: now - SUMMARY_MAX_AGE_MS - 1000, kind: 'install', packageName: 'old', code: 'ok' }] }
    writeFileSync(s.filePath, JSON.stringify(oldFile), 'utf8')
    return s.read().then((d2) => {
      assert.equal(d2.items.length, 0)
      writeFileSync(s.filePath, '### broken', 'utf8')
      return s.read().then((d3) => assert.deepEqual(d3.items, []))
    })
  })
})

console.log('\n[3] HTTP 路由：/health 只读、无后台循环扫描、非 owner 403')
await check('listBundles 抛错时 /health 回 verdict=unknown；连续 GET 不触发任何写操作；非 owner 拒绝', async () => {
  let listCalls = 0, writeCalls = 0
  let route = null, peer = { principal: { kind: 'owner' } }
  const manager = {
    async listBundles() { listCalls += 1; throw new Error('disk EACCES at C:\\Users\\secret\\profile') },
    async listPlugins() { return [] },
    async installBundle() { writeCalls += 1 }
  }
  const ctx = {
    get(n) { if (n === 'webServer') return { register(r) { route = r; return () => {} } }; if (n === 'pluginManager') return manager; return undefined },
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} }, on() { return () => {} }
  }
  process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:1/unreachable.json'
  const mod = await import(pathToFileURL(join(process.cwd(), 'plugin-market/lib/index.js')).href + '?health=' + Math.random())
  mod.apply(withTestProfile(ctx))
  const srv = http.createServer((q, s) => { void route.handler(q, s, peer) })
  await listenLocal(srv)
  const base = 'http://127.0.0.1:' + srv.address().port
  try {
    peer = { principal: { kind: 'viewer' } }
    assert.equal((await fetch(base + '/plugin-market/health')).status, 403)
    peer = { principal: { kind: 'owner' } }
    const r1 = await (await fetch(base + '/plugin-market/health')).json()
    assert.equal(r1.health.verdict, 'unknown')
    assert.ok(r1.health.findings.every((f) => !String(f.evidence).includes('C:\\Users')), 'findings 不得泄漏本机路径')
    manager.listBundles = async () => null
    const read = async () => (await (await fetch(base + '/plugin-market/health')).json()).health
    assert.equal((await read()).verdict, 'unknown')
    manager.listBundles = async () => [{ name: 'demo', enabled: true, installed: true, rows: [{ entryId: 'demo' }] }]
    for (const listPlugins of [undefined, async () => null, async () => { throw new Error('not ready') }]) {
      manager.listPlugins = listPlugins
      const report = await read()
      assert.equal(report.verdict, 'unknown')
      assert.ok(report.findings.some(f => f.code === 'plugins-read-failed'))
      assert.ok(!report.findings.some(f => ['enabled-but-not-running', 'bundles-read-failed'].includes(f.code)))
    }
    manager.listPlugins = async () => [{ entryId: 'demo', fiberPhase: 'active' }]
    assert.equal((await read()).verdict, 'ok')
    const callsBefore = listCalls
    await new Promise((r) => setTimeout(r, 1200))
    assert.equal(listCalls, callsBefore, '两次请求之间不得有后台循环扫描')
    assert.equal(writeCalls, 0, '体检绝不执行任何安装/写操作')
  } finally { srv.closeAllConnections?.(); srv.close() }
})

console.log('')
if (failures.length > 0) { console.log('MARKET-HEALTH-01 回归：' + passed + '/' + (passed + failures.length) + ' 通过'); process.exit(1) }
console.log('MARKET-HEALTH-01 回归：' + passed + '/' + passed + ' 全通过')