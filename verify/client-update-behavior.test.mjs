import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../plugin-market/ui-market/lib/client.js', import.meta.url), 'utf8')
const funcs = [
  'installedCountOf', 'updateCheck', 'UpdatesPane', 'updateAll', 'updateBundle', 'updateSpecFor',
  'submitInstall', 'awaitJob', 'confirmAfterJobGone', 'fetchInstallJobsShared',
  'handleInstallResult', 'installItem', 'PluginCard', 'goUpdates', 'bumpTick',
  'openTrustPreview', 'closeTrustPreview', 'startRequest', 'isCurrent', 'abortKey', 'confirmTrustPreview', 'runBatchUpdate'
]
const body = funcs.map(name => {
  const start = source.indexOf('function ' + name + '(')
  assert.notEqual(start, -1, name)
  const indent = source.slice(source.lastIndexOf('\n', start) + 1, start)
  const end = source.indexOf('\n' + indent + '}', start)
  assert.notEqual(end, -1, name)
  return source.slice(start, end + indent.length + 2)
}).join('\n')

const noop = () => {}
const render = (tag, props, ...children) => ({ tag, props, children })
const buttons = node => Array.isArray(node) ? node.flatMap(buttons)
  : node?.tag === 'button' ? [node] : node?.children?.flatMap(buttons) || []
function client(extra = {}) {
  const context = {
    t: (key, data) => data ? key + JSON.stringify(data) : key, el: render,
    IconDownload: noop, IconSpinner: noop, IconCheck: noop, IconAlert: noop, IconLayers: noop, IconInfo: noop, Badge: noop,
    PluginMark: noop, compareSection: () => null, copyJobDiagnostics: noop, errorCopy: () => ({ message: '' }), formatDate: String, EmptyState: noop,
    mountedRef: { current: true }, registryRef: { current: {} }, tokenRef: { current: 0 }, staleSnooze: { count: 0, preview: false, keys: [] }, installingJobsRef: { current: {} }, installStartedAtRef: { current: 0 },
    tabRefForCb: { current: 'updates' }, bumpInstalledTick: noop, descriptionText: noop, formatCount: noop,
    setBatch: noop, setNotice: noop, setUpdateResults: noop, setInstallJobs: noop,
    setPending: noop, noteRestartFrom: noop, maybeAskRestart: noop, batch: null,
    jobRunning: () => false, clearJob: noop, startJob: noop, trackJobs: noop,
    newRequestId: () => 'request', noticeFromResult: p => ({ applied: p.application === 'restart-required', text: p.application }),
    shortFailureText: e => e.message, setTrustPreview: () => {}, status: null,
    marketViewState: { updateSelection: {} }, persistViewField: noop, setUpdateSelection: noop, ...extra
  }
  Object.defineProperty(context, 'trustPreview', { get: () => context.__tpGet ? context.__tpGet() : null })
  return runInNewContext(body + '\n;({' + funcs.join(',') + '})', context)
}

let clicks = 0
const ui = client()
const current = { id: 'a/demo', name: 'demo', spec: 'demo', installed: true, updateAvailable: false }
const cardButtons = buttons(ui.PluginCard({ item: current, onInstall: () => clicks++ }))
const button = cardButtons.find(b => String(b.props.className || '').includes('dshpm-installAction')) || cardButtons[cardButtons.length - 1]
assert.equal(button.props.disabled, true)
if (!button.props.disabled) button.props.onClick()
assert.equal(clicks, 0)
ui.installItem(current) // 直接调用时也不能走入提交逻辑。
assert.equal(ui.updateCheck({ catalog: { available: false } }).unavailable, true)
assert.equal(ui.updateCheck({ catalog: { available: true, stale: true } }).stale, true)
assert.match(ui.updateCheck({ catalog: { available: true, unknown: 1 } }).text, /updates.unknown/)
assert.equal(ui.updateCheck({ catalog: { available: true, unknown: 0 } }).text, '')
assert.equal(ui.installedCountOf({ installedCount: 7, bundles: Array(36) }), 7)
assert.equal(ui.installedCountOf({ bundles: [{ installed: false }, { availability: 'installation' }, { installed: true }] }), 1)
assert.match(ui.updateCheck({ catalog: { available: true }, bundles: [{ name: 'legacy-package', updateBlocked: 'unsupported' }] }).text, /legacy-package/)
let reads = 0
client({ tab: 'discover', setTab: tab => assert.equal(tab, 'updates'), loadInstalled: () => reads++ }).goUpdates()
assert.equal(reads, 0)
client({ tab: 'updates', loadInstalled: () => reads++ }).goUpdates()
assert.equal(reads, 1)
client({ tabRefForCb: { current: 'discover' }, bumpCatalog: () => reads++ }).bumpTick()
assert.equal(reads, 2)

for (const [version, name, success] of [
  ['1.0.0', 'demo', false], [null, 'demo', false], ['2.0.0', 'demo', false],
  ['v2.0.0', '@scope/demo', true], ['1.0.0', '@scope/demo', false], [null, '@scope/demo', false]
]) {
  const api = { installed: async () => ({ bundles: [{ name, version }] }) }
  const result = await new Promise(resolve => client({ api }).confirmAfterJobGone('demo', resolve, {
    kind: 'update', packageName: '@scope/demo', previousVersion: '1.0.0', expectedVersion: '2.0.0'
  }, true))
  assert.equal(result.ok, success)
}

// 从渲染出的按钮触发整条批量链，重复作业必须继续轮询。
const updates = ['cancel', 'lost', 'restored', 'restart'].map(name => ({ name, version: '1.0.0', latest: '2.0.0' }))
const order = []
const notices = []
let summary
const api = {
  async installAsync({ name }) {
    order.push('submit ' + name)
    return { deduped: name === 'cancel', job: { id: name } }
  },
  async installed() { return { bundles: updates } },
  async installJobs() {
    const id = order.at(-1).split(' ')[1]
    order.push('poll ' + id)
    const job = {
      cancel: { state: 'cancelled' }, restored: { state: 'failed', result: { restored: true }, error: 'restored' },
      restart: { state: 'succeeded', result: { application: 'restart-required' } }
    }[id]
    return { active: [], finished: job ? [{ ...job, id }] : [] }
  }
}
let tpState = null
const tpApi = {
  ...api,
  async targetPreview(body) {
    const u = updates.find(x => x.name === body.name)
    return { preview: { id: u.name, name: u.name, version: u.latest, fingerprint: { id: u.name, version: u.latest } } }
  }
}
const flow = client({
  api: tpApi, updateBundles: updates, status: null,
  __tpGet: () => tpState,
  setTrustPreview: updater => { tpState = typeof updater === 'function' ? updater(tpState) : updater },
  setNotice: n => { notices.push(n); summary = n }
})
const pane = list => flow.UpdatesPane({ state: { phase: 'ready', data: { bundles: list } }, bundles: list, onUpdateAll: flow.updateAll })
const batchButton = list => buttons(pane(list)).find(b => b.props.className.includes('dshpm-updateAll'))
assert.equal(batchButton(updates.slice(0, 1)), undefined)
batchButton(updates).props.onClick()
await new Promise(resolve => setImmediate(resolve))
// 批量更新必须先弹出确认清单，确认后才执行（此时 order 为空）
assert.deepEqual(order, [])
assert.ok(tpState && tpState.loading === false && tpState.items.length === updates.length)
flow.confirmTrustPreview()
for (let tick = 0; tick < 100 && !notices.some(n => /notice\.updateAllDone/.test(n.text)); tick += 1) {
  await new Promise(resolve => setImmediate(resolve))
}
assert.ok(notices.some(n => /notice\.updateAllDone/.test(n.text)), '必须收到批量汇总回执；notices=' + JSON.stringify(notices))
assert.deepEqual(order, updates.flatMap(({ name }) => ['submit ' + name, 'poll ' + name]))
summary = notices.filter(n => /notice\.updateAllDone/.test(n.text)).pop() || summary
assert.match(summary.text, /"ok":1,"fail":1/)
assert.match(summary.text, /"cancelled":1,"skipped":0,"unknown":1/)
console.log('更新入口、取消、回装、版本核对及批量结果验证通过')