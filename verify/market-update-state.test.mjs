import { withTestProfile } from './lib/test-profile.mjs'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { apply } from '../plugin-market/lib/index.js'
import { joinInstalled, normalizeItem, normalizeCatalog, resolveCatalogTarget } from '../plugin-market/lib/catalog.js'

const git = 'https://github.com/o/demo'
const commit = git + '#' + 'a'.repeat(40)
const plugins = [
  { owner: 'o', name: 'demo', url: git, version: '2.0.0', description: 'two', stars: 1000 },
  { owner: 'o', name: 'two', npm: 'two', version: '2.0.0', engines: { dsh: '>=0.4.0-0' }, changelog: 'Version notes' }
]
const bundles = [
  { name: 'demo', version: '1.0.0', installed: true, update: 'git', source: git + '#' + 'a'.repeat(40) },
  { name: 'two', version: '1.0.0', installed: true, update: 'registry' }
]
const repeated = normalizeCatalog({ plugins: [
  { owner: 'same', name: 'dup', npm: 'a' },
  { owner: 'same', name: 'dup', npm: 'b' }
] }).plugins
assert.equal(resolveCatalogTarget(repeated, { id: 'same/dup' }).code, 'ambiguous')
assert.equal(resolveCatalogTarget(repeated, { name: 'a' }).code, 'ambiguous')
assert.notEqual(repeated[0].viewKey, repeated[1].viewKey)
assert.ok(repeated.every(item => !item.installable))
const catalog = plugins.map(normalizeItem)
const first = joinInstalled(catalog, bundles)
assert.equal(first, joinInstalled(catalog, bundles.map(b => ({ ...b }))))
bundles[1].version = '2.0.0'
assert.equal(joinInstalled(catalog, bundles)[1].updateAvailable, false)
assert.equal(first[1].updateAvailable, true)
bundles[1].version = '1.0.0'

let offline = true, requests = 0, handler
const events = {}, actions = []
const manager = {
  async listBundles() { return bundles },
  async installBundle() { actions.push('install'); return { application: 'failed' } },
  async updateBundle(name, version, options) {
    actions.push([name, version, options?.spec])
    return { result: { application: 'cancelled', changed: false } }
  }
}
process.env.DSHM_REGISTRY_URL = 'http://127.0.0.1:12345/plugins.json'
globalThis.fetch = async () => {
  requests++
  if (offline) throw new Error('fixture offline')
  return Response.json({ count: 2, plugins })
}
apply(withTestProfile({
  get: key => key === 'pluginManager' ? manager : undefined,
  on: (key, callback) => { events[key] = callback },
  webServer: { register(route) { handler = route.handler; return () => {} } }
}))
async function request(path, payload) {
  const req = Object.assign(Readable.from(payload ? [Buffer.from(JSON.stringify(payload))] : []), {
    url: '/plugin-market/' + path, method: payload ? 'POST' : 'GET',
    headers: { host: '127.0.0.1:1', origin: 'http://127.0.0.1:1', 'content-type': 'application/json' },
    socket: { remoteAddress: '127.0.0.1' }
  })
  let out
  await handler(req, { writeHead() {}, setHeader() {}, end(chunk) { out = JSON.parse(chunk) } }, { principal: { kind: 'owner' } })
  return out
}

const unavailable = await request('installed')
assert.equal(unavailable.catalog.available, false)
assert.equal(unavailable.bundles.length, 2)
assert.ok(unavailable.catalog.error)
offline = false
assert.ok((await request('refresh', {})).ok)
const start = requests
const exact = await request('catalog?query=two&pageSize=1')
assert.equal(exact.items[0].npm, 'two', '精确包名优先于高星介绍命中')
assert.equal(exact.items[0].dshRange, '>=0.4.0-0')
assert.equal(exact.items[0].changelog, 'Version notes')
assert.equal((await request('catalog?query=two&sort=top')).items[0].name, 'demo')
const repo = await request('catalog?source=git&query=two&pageSize=1')
assert.equal(repo.page.total, 1)
assert.equal(repo.items[0].releasesUrl, git + '/releases')
assert.equal((await request('catalog?source=npm')).page.total, 1)
assert.equal((await request('catalog?source=bogus')).ok, false)
const readBundles = manager.listBundles
manager.listBundles = async () => null
assert.equal((await request('catalog')).installedKnown, false)
manager.listBundles = readBundles
assert.equal((await request('catalog')).installedKnown, true)
for (const [capability, expected] of [[undefined, false], [null, false], ['registry', true]]) {
  if (capability === undefined) delete bundles[1].update
  else bundles[1].update = capability
  events['plugin-manager/operation']?.({ phase: 'settled' })
  const installed = await request('installed')
  const discover = await request('catalog')
  assert.equal(installed.bundles[1].updateAvailable, expected)
  assert.equal(discover.items.find(item => item.name === 'two').updateAvailable, expected)
  assert.equal(installed.bundles[0].updateBlocked, 'git-commit')
  assert.equal(installed.catalog.available, true)
  assert.equal(installed.catalog.unknown, 0)
}
// DSH 0.4.x 对旧 tgz 来源省略 update，listBundles 还包含内置和待安装的可选项。
delete bundles[1].update
bundles[1].source = 'https://registry.npmjs.org/two/-/two-1.0.0.tgz'
bundles.push(
  ...Array.from({ length: 27 }, (_, i) => ({ name: 'builtin-' + i, installed: false, availability: 'installation' })),
  ...Array.from({ length: 2 }, (_, i) => ({ name: 'optional-' + i, installed: false, availability: 'missing', official: true })),
  { name: 'local', installed: true, availability: 'profile', source: 'link:/local' },
  { name: 'deepseek-harness-market', installed: true, update: 'registry' },
  { name: 'unpinned', installed: true, availability: 'profile', source: 'github:o/unpinned' },
  { name: 'local2', installed: true, availability: 'profile', source: 'file:/another' },
  { name: 'unlisted', installed: true, update: 'registry' }
)
const inventory = await request('installed')
assert.equal(inventory.bundles.length, 36)
assert.equal(inventory.installedCount, 7)
assert.equal(inventory.catalog.unknown, 1)
delete bundles.at(-1).update
assert.equal((await request('installed')).catalog.unknown, 0)
assert.equal(inventory.bundles[1].updateBlocked, 'unsupported')
assert.equal(inventory.bundles[1].updateAvailable, false)
assert.equal((await request('catalog')).items.find(i => i.name === 'two').updateAvailable, false)
const denied = await request('install', { name: 'two', spec: 'two', kind: 'update' })
assert.equal(denied.ok, false)
assert.equal(actions.length, 0)
bundles.length = 2
bundles[1].source = 'two@1.0.0'
bundles[1].update = 'registry'
assert.equal((await request('installed')).bundles[1].updateAvailable, true)
assert.equal((await request('catalog')).items.find(i => i.name === 'two').updateAvailable, true)
assert.equal(requests, start)
offline = true
assert.equal((await request('refresh', {})).ok, false)
const stale = await request('installed')
assert.equal(stale.catalog.stale, true)
assert.equal(stale.bundles[1].latest, '2.0.0')
assert.ok(stale.catalog.fetchedAt)
offline = false
assert.ok((await request('refresh', {})).ok)
assert.equal((await request('installed')).catalog.stale, false)

const update = { name: 'demo', spec: git, kind: 'update' }
assert.equal((await request('install', update)).ok, false)
assert.equal((await request('install', { ...update, gitSpec: git + '#main' })).ok, false)
assert.equal(actions.length, 0)
plugins[0].url = commit
plugins[0].spec = commit
await request('refresh', {})
const submitted = await request('install', { ...update, async: true, gitSpec: commit })
await new Promise(resolve => setImmediate(resolve))
const jobs = await request('install-jobs')
assert.equal(jobs.finished.find(job => job.id === submitted.job.id).state, 'cancelled')
assert.deepEqual(actions, [['demo', '2.0.0', commit]])
console.log('更新能力、版本缓存、离线回退、Git 固定提交与取消状态通过')
