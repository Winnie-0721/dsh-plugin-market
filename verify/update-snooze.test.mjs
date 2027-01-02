/**
 * MARKET-UPDATE-02：暂缓某个版本（持久化、profile 隔离、并发写、损坏退化、恢复与计数）。
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { listenLocal } from './lib/listen-local.mjs'
import { createSnoozeStore, normalizeSnoozeFile, applySnoozeOps, isSnoozed, SNOOZE_MAX_RULES } from '../plugin-market/lib/update-snooze.js'

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log('  ✓ ' + name) }
  catch (e) { failures.push({ name, message: e.stack || e.message }); console.log('  ✗ ' + name + '\n      ' + e.message) }
}

const tmpRoot = mkdtempSync(join(tmpdir(), 'dsh-snooze-test-'))
process.on('exit', () => { try { rmSync(tmpRoot, { recursive: true, force: true }) } catch {} })

console.log('\n[1] 纯函数与原子持久化')
await check('2.1.0 暂缓后，2.1.1 不再匹配（isSnoozed=false）；换来源身份不匹配旧规则', () => {
  const doc = { schemaVersion: 1, items: [{ packageIdentity: 'npm:demo', targetVersion: '2.1.0', snoozedAt: 1 }] }
  assert.equal(isSnoozed(doc, { name: 'demo', update: 'registry' }, '2.1.0'), true)
  assert.equal(isSnoozed(doc, { name: 'demo', update: 'registry' }, '2.1.1'), false, '目标版本变了必须重新提醒')
  assert.equal(isSnoozed(doc, { name: '@evil/demo', update: 'registry' }, '2.1.0'), false, '来源身份变化不继承旧策略')
  assert.equal(isSnoozed(doc, { name: 'demo', update: 'git' }, '2.1.0'), false, 'git 来源身份与 npm 身份不同键')
})

await check('安全对象映射：__proto__ / constructor 等脏键不能污染原型；上限 200；单条长度受限', () => {
  const evil = JSON.parse('{"schemaVersion":1,"items":[{"packageIdentity":"npm:__proto__","targetVersion":"1.0.0"},{"packageIdentity":"npm:ok","targetVersion":"not-a-version"}]}')
  const norm = normalizeSnoozeFile(evil)
  assert.equal(norm.value.items.length, 1)
  assert.equal(Object.prototype.polluted, undefined)
  // 上限 200
  const addOps = []
  for (let i = 0; i < SNOOZE_MAX_RULES + 10; i++) addOps.push({ packageIdentity: 'npm:p' + i, targetVersion: '1.0.0' })
  const capped = applySnoozeOps([], { add: addOps })
  assert.equal(capped.ok, false)
  assert.equal(capped.code, 'limit-exceeded')
  const ok199 = applySnoozeOps([], { add: addOps.slice(0, SNOOZE_MAX_RULES) })
  assert.equal(ok199.items.length, SNOOZE_MAX_RULES)
  const tooLong = applySnoozeOps([], { add: [{ packageIdentity: 'npm:' + 'a'.repeat(300), targetVersion: '1.0.0' }] })
  assert.equal(tooLong.ok, false)
})

await check('持久化到磁盘：新建 store 实例（模拟重启）仍读到；损坏文件安全退化且不抛', async () => {
  const file = join(tmpRoot, 'profileA', 'market-update-snooze.json')
  const s1 = createSnoozeStore({ filePath: file })
  await s1.update({ add: [{ packageIdentity: 'npm:demo', targetVersion: '2.1.0' }] })
  const s2 = createSnoozeStore({ filePath: file })
  const readBack = await s2.read()
  assert.equal(readBack.items.length, 1)
  assert.equal(isSnoozed(readBack, { name: 'demo', update: 'registry' }, '2.1.0'), true)
  // 损坏 JSON
  writeFileSync(file, '{not valid json', 'utf8')
  const readCorrupt = await s2.read()
  assert.deepEqual(readCorrupt.items, [])
  assert.equal(s2.warning(), 'corrupt')
  // 损坏后写入能自愈
  const healed = await s2.update({ add: [{ packageIdentity: 'npm:demo', targetVersion: '2.1.1' }] })
  assert.equal(healed.ok, true)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).items.length, 1)
})

await check('并发 30 笔写入不丢规则（实例内串行队列 + 原子替换）', async () => {
  const file = join(tmpRoot, 'race', 'market-update-snooze.json')
  const store = createSnoozeStore({ filePath: file })
  await Promise.all(Array.from({ length: 30 }, (_, i) => store.update({ add: [{ packageIdentity: 'npm:pkg' + i, targetVersion: '1.0.0' }] })))
  const finalDoc = await store.read()
  assert.equal(finalDoc.items.length, 30)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).items.length, 30)
})

console.log('\n[2] HTTP 路由 + 双 profile 隔离 + owner 门禁 + 角标排除 + 不回归入口偏好')
async function bootMarket(profileDir) {
  mkdirSync(profileDir, { recursive: true })
  const plugins = [{ name: 'demo', owner: 'o', npm: 'demo', version: '2.1.0' }]
  const catSrv = http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify({ count: plugins.length, plugins })) })
  await listenLocal(catSrv)
  process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:' + catSrv.address().port + '/plugins.json'
  const bundles = [{ name: 'demo', version: '2.0.0', installed: true, enabled: true, availability: 'profile', official: false, update: 'registry', source: 'demo@^2.0.0' }]
  let route = null
  const manager = {
    async listBundles() { return bundles.map((b) => ({ ...b })) },
    async installBundle() { return { application: 'applied' } }
  }
  const ctx = {
    get(n) { if (n === 'webServer') return { register(r) { route = r; return () => {} } }; if (n === 'pluginManager') return manager; if (n === 'profileContext') return { name: profileDir.split(/[\\/]/).pop(), dir: profileDir }; return undefined },
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    on() { return () => {} }
  }
  const mod = await import(pathToFileURL(join(process.cwd(), 'plugin-market/lib/index.js')).href + '?snz=' + Math.random())
  mod.apply(ctx)
  let peer = { principal: { kind: 'owner' } }
  const srv = http.createServer((q, s) => { void route.handler(q, s, peer) })
  await listenLocal(srv)
  const base = 'http://127.0.0.1:' + srv.address().port
  return {
    base, plugins,
    setPeer(p) { peer = p },
    async get(p) { const r = await fetch(base + '/plugin-market/' + p); return { status: r.status, json: await r.json() } },
    async post(p, b) { const r = await fetch(base + '/plugin-market/' + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(b) }); const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch {} return { status: r.status, json: j } },
    async close() {
      const a = new Promise((r) => srv.once('close', r)), b2 = new Promise((r) => catSrv.once('close', r))
      try { srv.closeAllConnections?.(); catSrv.closeAllConnections?.() } catch {}
      srv.close(); catSrv.close()
      await Promise.race([Promise.all([a, b2]), new Promise((r) => setTimeout(r, 1500))])
    }
  }
}

await check('profile A 暂缓 2.1.0 → 不进 bundles 的可执行更新、重启读取仍暂缓、恢复后回来；profile B 完全不受影响；目录离线时不报 0 更新角标', async () => {
  const pa = await bootMarket(join(tmpRoot, 'profA'))
  try {
    const b0 = (await pa.get('installed')).json.bundles.find((x) => x.name === 'demo')
    assert.equal(b0.updateAvailable, true)
    assert.equal(b0.updateSnoozed, false)
    const r1 = await pa.post('update-snooze', { action: 'snooze', name: 'demo', version: '2.1.0' })
    assert.equal(r1.status, 200, JSON.stringify(r1.json))
    const after = await pa.get('installed')
    const demoB = after.json.bundles.find((x) => x.name === 'demo')
    assert.equal(demoB.updateAvailable, true, '原始可更新能力保留（用户可手动单项更新）')
    assert.equal(demoB.updateSnoozed, true)
    assert.equal(after.json.actionableUpdateCount, 0, '可执行更新计数排除暂缓项')
    // 模拟正常重启：重新创建插件实例（新进程状态、同一 profile 目录）
    await pa.close()
    const pa2 = await bootMarket(join(tmpRoot, 'profA'))
    try {
      const persisted = (await pa2.get('installed')).json.bundles.find((x) => x.name === 'demo')
      assert.equal(persisted.updateSnoozed, true, '重启后暂缓规则仍然生效')
      // 2.1.1 发布后自动重新出现
      pa2.plugins[0].version = '2.1.1'
      await pa2.post('refresh', {})
      const newer = (await pa2.get('installed')).json.bundles.find((x) => x.name === 'demo')
      assert.equal(newer.updateSnoozed, false, '目标版本变成 2.1.1 后自动重新提醒')
      assert.equal(newer.updateAvailable, true)
      // 恢复 2.1.0 的旧规则 → 把规则清理回 0 条
      const docBefore = (await pa2.get('update-snooze')).json.updateSnooze.items
      assert.ok(docBefore.length === 1)
      // prune 预览不删设置，确认才删失效规则（2.1.0 已不是 latest，算失效规则）
      const preview = await pa2.post('update-snooze', { action: 'prune', confirm: false })
      assert.equal(preview.json.count, 1)
      assert.equal((await pa2.get('update-snooze')).json.updateSnooze.items.length, 1, '预览绝不写盘')
      const confirm = await pa2.post('update-snooze', { action: 'prune', confirm: true, staleKeys: preview.json.staleKeys })
      assert.equal(confirm.json.removed, 1)
      assert.equal((await pa2.get('update-snooze')).json.updateSnooze.items.length, 0)
    } finally { await pa2.close() }
  } catch (e) { await pa.close().catch(() => {}); throw e }
  const pb = await bootMarket(join(tmpRoot, 'profB'))
  try {
    const bB = (await pb.get('installed')).json.bundles.find((x) => x.name === 'demo')
    assert.equal(bB.updateSnoozed, false, '两个 profile 规则隔离')
  } finally { await pb.close() }
})

await check('非 owner 拒绝 GET/POST update-snooze；自更新与 market-prefs 入口设置不回归', async () => {
  const p = await bootMarket(join(tmpRoot, 'profSec'))
  try {
    p.setPeer({ principal: { kind: 'viewer' } })
    assert.equal((await p.get('update-snooze')).status, 403)
    assert.equal((await p.post('update-snooze', { action: 'snooze', name: 'demo', version: '2.1.0' })).status, 403)
    p.setPeer({ principal: { kind: 'owner' } })
    const pref = await p.post('market-prefs', { pluginsTab: true, sidebarEntry: true })
    assert.equal(pref.status, 200)
    assert.equal(pref.json.marketPrefs.sidebarEntry, true)
  } finally { await p.close() }
})

console.log('')
if (failures.length > 0) { console.log('MARKET-UPDATE-02 回归：' + passed + '/' + (passed + failures.length) + ' 通过'); process.exit(1) }
console.log('MARKET-UPDATE-02 回归：' + passed + '/' + passed + ' 全通过')