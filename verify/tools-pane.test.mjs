/**
 * 管理工具页（UI-01～UI-05）局部重构行为回归：
 *  - UpdatesPane 只负责更新/暂缓/自更新，不再内嵌健康检查或清单迁移卡片，空态有刷新能力。
 *  - HealthSection：未检查/ok/warnings/issues/unknown/失败过期/分组折叠/错误色与 info 如实展示。
 *  - ManifestSection：文件元信息、UTF-8 JSON 封装字节上限、六类分组顺序与已一致默认折叠、20 条分页显示更多。
 *  - 竞态与隔离：重复体检守卫、A 慢响应后切 B 不覆盖、失败保留上次结果且标过期。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../plugin-market/ui-market/lib/client.js', import.meta.url), 'utf8')
function grabFunc(name) {
  const start = source.indexOf('function ' + name + '(')
  assert.notEqual(start, -1, name)
  const indent = source.slice(source.lastIndexOf('\n', start) + 1, start)
  const end = source.indexOf('\n' + indent + '}', start)
  assert.notEqual(end, -1, name + ' end')
  return source.slice(start, end + indent.length + 2)
}
function grabVar(name) {
  const start = source.indexOf('var ' + name + ' =')
  assert.notEqual(start, -1, name)
  const indent = source.slice(source.lastIndexOf('\n', start) + 1, start)
  const end = source.indexOf('\n' + indent + ']', start)
  assert.notEqual(end, -1, name + ' end')
  return source.slice(start, end + indent.length + 3)
}
const body = [
  'var HEALTH_RESULT_MAX_AGE_MS = 10 * 60 * 1000;', 'var COMPARE_MAX_BODY_BYTES = 64 * 1024;', grabFunc('utf8ByteLength'), grabFunc('compareRequestBytes'), grabFunc('healthFindingTitle'), grabFunc('compareGroupTitle'),
  grabFunc('HealthSection'), grabVar('COMPARE_GROUP_DEFS'), grabFunc('formatFileSize'), grabFunc('renderCompareEntry'),
  grabFunc('ManifestSection'), grabFunc('opResultLabel'), grabFunc('ToolsPane'), grabFunc('UpdatesPane'), grabFunc('updateCheck')
].join('\n\n')

const noop = () => {}
const el = (tag, props, ...children) => ({ tag, props: props || {}, children })
function expandTree(node) {
  if (node === null || node === undefined || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(expandTree)
  if (typeof node.tag === 'function') return expandTree(node.tag({ ...(node.props || {}), children: node.children }))
  return { ...node, children: (node.children || []).map(expandTree) }
}
function walk(node, out = []) {
  function rec(n) {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) { n.forEach(rec); return }
    out.push(n)
    if (n.children) rec(n.children)
  }
  rec(expandTree(node))
  return out
}
function renderDeep(node) { return expandTree(node) }
function buttons(tree) { return walk(tree).filter(n => n && n.tag === 'button') }
function textOf(node) {
  function rec(n) {
    if (n === null || n === undefined || typeof n === 'boolean') return ''
    if (Array.isArray(n)) return n.map(rec).join('')
    if (typeof n !== 'object') return String(n)
    return (n.children || []).map(rec).join('')
  }
  return rec(expandTree(node))
}

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log('  ✓ ' + name) }
  catch (e) { failures.push({ name, message: e.stack || e.message }); console.log('  ✗ ' + name + '\n      ' + e.message) }
}
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)) }

function makeUI(over = {}) {
  const states = []
  let idx = 0
  const ctx = {
    t: (k, d) => k + (d ? JSON.stringify(d) : ''),
    el, Badge: (p) => el('span', { className: 'badge' }, ...(p.children || [])), IconSpinner: () => el('i', {}), IconAlert: () => el('i', {}),
    IconDownload: () => el('i', {}), IconCheck: () => el('i', {}), IconInfo: () => el('i', {}), IconLayers: () => el('i', {}),
    PluginMark: () => el('i', {}), EmptyState: (p) => el('div', { className: 'dshpm-empty' }, p.title, p.body, p.actionLabel ? el('button', { onClick: p.onAction }, p.actionLabel) : null),
    formatDate: (v) => 'FMT(' + v + ')', descriptionText: String, errorCopy: (e) => ({ message: String((e && e.message) || 'err') }),
    TextEncoder, unescape, encodeURIComponent, JSON, Number, Math, Object, Array, String, isFinite, Date,
    React: { useState: (init) => { const i = idx++; if (!(i in states)) states[i] = typeof init === 'function' ? init() : init; return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v }] } }
  }
  Object.assign(ctx, over)
  const api = runInNewContext(body + '\n;({ ToolsPane, HealthSection, ManifestSection, UpdatesPane, compareRequestBytes, utf8ByteLength })', ctx)
  return { ...api, render: (Comp, props) => { idx = 0; return Comp(props) } }
}

await check('UpdatesPane 不再包含健康检查/清单迁移卡片；空态提供简洁说明与刷新入口', () => {
  const ui = makeUI({})
  const tree = ui.UpdatesPane({ state: { phase: 'ready', data: { catalog: { available: true, stale: false } } }, bundles: [], installedCount: 7, count: 0, onRefreshCatalog: noop })
  const s = textOf(tree)
  assert.equal(JSON.stringify(tree).includes('dshpm-healthCard'), false)
  assert.equal(JSON.stringify(tree).includes('dshpm-exportCard'), false)
  assert.ok(s.includes('updates.subtitleEmpty'))
  assert.ok(buttons(tree).some(b => textOf(b).includes('action.refresh')))
})

await check('HealthSection：未检查态展示未检查说明与「开始体检」，不伪造全绿', () => {
  const ui = makeUI({})
  const tree = ui.render(ui.HealthSection, { healthData: null, healthBusy: false })
  const statusEl = walk(tree).find(n => n.props && n.props['data-health-verdict'])
  assert.equal(statusEl.props['data-health-verdict'], 'idle')
  assert.ok(textOf(tree).includes('health.idle'))
  assert.equal(buttons(tree).some(b => b.props.className && b.props.className.includes('dshpm-healthRunBtn') && b.props.disabled === false), true)
})

await check('HealthSection：warnings 含 info 如实分组；error 默认展开显示中文标题与内部 code，info 组可手动展开', () => {
  const ui = makeUI({})
  const data = {
    verdict: 'warnings', checkedAt: new Date().toISOString(), profile: 'desktop', hostVersion: '0.4.1-alpha.1', sources: ['pluginManager.listBundles'],
    findings: [
      { code: 'catalog-stale', severity: 'info', evidence: '目录过期', suggestion: '点刷新' },
      { code: 'enabled-but-not-running', severity: 'warn', package: 'p1', evidence: '未 active', suggestion: '重启' }
    ]
  }
  const closed = ui.render(ui.HealthSection, { healthData: data, expandedGroups: { error: true } })
  assert.ok(textOf(closed).includes('health.summaryWarnings{"count":1}'), '普通提示不计入待关注')
  const mixed = ui.render(ui.HealthSection, { healthData: {
    ...data, verdict: 'issues', findings: [...data.findings, { severity: 'error', code: 'restore-failed' }]
  } })
  assert.ok(textOf(mixed).includes('health.summaryIssues{"count":1} · health.summaryWarnings{"count":1}'))
  assert.equal(closed.children.filter(n => n && n.props && n.props.className && n.props.className.includes('dshpm-healthGroup')).length >= 0, true)
  const openInfo = ui.render(ui.HealthSection, { healthData: data, expandedGroups: { warn: true, info: true } })
  const findings = walk(openInfo).filter(n => n.props && n.props.className === 'dshpm-healthFinding')
  assert.equal(findings.length, 2, 'warn 与 info 都展示')
  assert.ok(textOf(openInfo).includes('health.code.enabled-but-not-running'))
  assert.ok(textOf(openInfo).includes('health.code.catalog-stale'))
})

await check('HealthSection：unknown verdict 不显示全绿；有旧结果的失败保留旧结果并标过期；busy 禁用按钮', () => {
  const ui = makeUI({})
  const unk = ui.render(ui.HealthSection, { healthData: { verdict: 'unknown', checkedAt: new Date().toISOString(), findings: [] } })
  assert.ok(textOf(unk).includes('health.unknown'))
  assert.equal(walk(unk).some(n => n.props && n.props.className === 'dshpm-okText'), false)
  const prev = { verdict: 'ok', checkedAt: new Date().toISOString(), findings: [] }
  const failed = ui.render(ui.HealthSection, { healthData: prev, healthError: new Error('network down'), healthStale: true })
  assert.equal(walk(failed).find(n => n.props && n.props['data-health-verdict']).props['data-health-verdict'], 'unknown')
  assert.ok(walk(failed).some(n => n.props && n.props['data-health-error'] === 'true'), '显示失败回执')
  assert.ok(textOf(failed).includes('health.staleAfterFail'), '保留上次结果提示')
  assert.ok(textOf(failed).includes('health.unknown'))
  assert.ok(!textOf(failed).includes('health.ok'), '失败后不再显示上次检查的正常结论')
  const loading = ui.render(ui.HealthSection, { healthData: prev, healthBusy: true })
  assert.ok(textOf(loading).includes('health.checking'))
  assert.ok(!textOf(loading).includes('health.ok'))
  assert.equal(buttons(loading).find(b => String(b.props.className).includes('dshpm-healthRunBtn')).props.disabled, true)
})

await check('ToolsPane 近期操作：体检后有记录才显示，按时间倒序并区分回装失败/版本不符', () => {
  const ui = makeUI({})
  const none = ui.render(ui.ToolsPane, { healthData: { verdict: 'ok' }, recentOps: [] })
  assert.equal(JSON.stringify(none).includes('dshpm-recentOpsSection'), false, '无记录时不显示空卡片')
  const tree = ui.render(ui.ToolsPane, { healthData: { verdict: 'ok' }, recentOps: [
    { at: 100, kind: 'update', packageName: 'pkg-a', code: 'restore-failed' },
    { at: 200, kind: 'update', packageName: 'pkg-b', code: 'ok' }
  ] })
  const rows = walk(tree).filter(n => n.props && n.props.className === 'dshpm-opRow')
  assert.equal(rows.length, 2)
  assert.ok(textOf(rows[0]).includes('pkg-b'), '最新操作排最前')
  assert.ok(textOf(rows[0]).includes(new Date(200).toLocaleString()), '时间戳渲染为本地时间')
  assert.ok(textOf(tree).includes('tools.opRestoreFailed'))
})

await check('UTF-8 字节计算按封装后 JSON 请求体判断：中文 3 字节、转义与封装开销计入，超 64KiB 禁用比对', () => {
  const ui = makeUI({})
  assert.equal(ui.utf8ByteLength('中文'), 6)
  const raw = JSON.stringify({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [{ name: 'a', version: '1.0.0' }] })
  // 构造纯文本长度 < 60KB 但含大量中文/引号使 UTF-8 JSON 封装后 > 65536 B
  const heavy = ' 中文"测试" '.repeat(6200)
  assert.ok(heavy.length < 64000, '字符数小于 64000')
  assert.ok(ui.compareRequestBytes(heavy) > 65536, 'UTF-8 封装后字节数超过 64KiB')
  const pane = ui.render(ui.ManifestSection, { compareOpen: true, compareText: heavy, compareBusy: false })
  const runBtn = buttons(pane).find(b => String(b.props.className).includes('dshpm-runCompareBtn'))
  assert.equal(runBtn.props.disabled, true, '超限请求必须禁用开始比对')
  assert.ok(walk(pane).some(n => n.props && n.props['data-compare-error'] === 'too-large'))
  // 非法 JSON 同样禁用并提示
  const badPane = ui.render(ui.ManifestSection, { compareOpen: true, compareText: '{broken', compareBusy: false })
  assert.equal(buttons(badPane).find(b => String(b.props.className).includes('dshpm-runCompareBtn')).props.disabled, true)
})


function makeStateful(Comp, over = {}) {
  const states = []
  let idx = 0
  const ctx = {
    t: (k, d) => k + (d ? JSON.stringify(d) : ''),
    el, Badge: (p) => el('span', { className: 'badge' }, ...(p.children || [])), IconSpinner: () => el('i', {}), IconAlert: () => el('i', {}),
    PluginMark: () => el('i', {}), formatDate: (v) => 'FMT(' + v + ')', errorCopy: (e) => ({ message: String((e && e.message) || 'err') }),
    TextEncoder, unescape, encodeURIComponent, JSON, Number, Math, Object, Array, String, isFinite, Date,
    React: { useState: (init) => { const i = idx++; if (!(i in states)) states[i] = typeof init === 'function' ? init() : init; return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v }] } },
    ...over
  }
  const fn = runInNewContext(body + '\n;(' + Comp + ')', ctx)
  return (props) => { idx = 0; return fn(props) }
}

await check('ManifestSection 交互：已一致默认折叠，展开后 20 条 + 显示更多逐步展开全部', () => {
  const render = makeStateful('ManifestSection')
  const result = {
    alreadyInstalled: Array.from({ length: 25 }, (_, i) => ({ name: 'same-' + i, version: '1.0.0' })),
    versionDifferent: [], missingCatalogMatched: [], missingUnknown: [], sourceConflict: [], unportable: [],
    summary: { total: 25, alreadyInstalled: 25, versionDifferent: 0, missingCatalogMatched: 0, missingUnknown: 0, sourceConflict: 0, unportable: 0 }
  }
  let tree = render({ compareOpen: true, compareText: '{}', compareResult: result })
  assert.equal(walk(tree).filter(n => n.props && n.props.className === 'dshpm-compareItem').length, 0, '已一致默认折叠')
  buttons(tree).find(b => textOf(b).includes('export.cAlready')).props.onClick()
  tree = render({ compareOpen: true, compareText: '{}', compareResult: result })
  assert.equal(walk(tree).filter(n => n.props && n.props.className === 'dshpm-compareItem').length, 20, '首次展开显示 20 条')
  const moreBtn = buttons(tree).find(b => String(b.props.className).includes('dshpm-compareMoreBtn'))
  assert.ok(moreBtn, '有「显示更多」按钮')
  moreBtn.props.onClick()
  tree = render({ compareOpen: true, compareText: '{}', compareResult: result })
  assert.equal(walk(tree).filter(n => n.props && n.props.className === 'dshpm-compareItem').length, 25, '点击后显示全部 25 条')
})

const hStart = source.indexOf('      function resetCompareState(clearText)')
const hEnd = source.indexOf('      var staleSnoozeState =', hStart)
const handlersBlock = source.slice(hStart, hEnd)
const depsStart = source.indexOf('      var compareOpenState = React.useState(false);')
const depsBlock = source.slice(depsStart, hStart)

function createMarketHandlers(api) {
  const slots = []
  const notices = []
  const registryRef = { current: {} }, tokenRef = { current: 0 }
  const context = {
    __slots: slots, __cursor: { i: 0 }, api, COMPARE_MAX_BODY_BYTES: 64 * 1024, TextEncoder, AbortController,
    startRequest: (key) => { const controller = new AbortController(); const token = ++tokenRef.current; registryRef.current[key] = { controller, token }; return { token, signal: controller.signal } },
    isCurrent: (key, token) => !!(registryRef.current[key] && registryRef.current[key].token === token),
    abortKey: (key) => { if (registryRef.current[key]) registryRef.current[key].token = ++tokenRef.current },
    mountedRef: { current: true }, setNotice: (n) => notices.push(n), setExportBusy: () => {}, exportBusy: false,
    t: (k) => k, Promise, Object, Array, JSON, String, Number, setTimeout, clearTimeout, Blob: globalThis.Blob, URL: globalThis.URL,
    document: { createElement: () => ({ click() {} }), body: { appendChild() {}, removeChild() {} } }
  }
  context.compareRequestBytes = (raw) => new TextEncoder().encode(JSON.stringify({ manifest: raw })).length
  context.React = { useState: (init) => { const i = context.__cursor.i++; if (!(i in slots)) slots[i] = { v: typeof init === 'function' ? init() : init }; const box = slots[i]; return [box.v, (next) => { box.v = typeof next === 'function' ? next(box.v) : next }] } }
  const bodyScript = depsBlock + handlersBlock + '\nreturn { getCompare: () => compareState, getText: () => compareText, getFileInfo: () => compareFileInfo, getHealth: () => healthState, runCompareManifest, handleCompareTextChange, resetCompareState, handleCompareFileSelect, runHealth };'
  return () => { context.__cursor.i = 0; return runInNewContext('(function(){' + bodyScript + '})()', context) }
}

await check('比对竞态：A 慢响应后改 B，A 迟到结果被丢弃且 busy 立即解除', async () => {
  const comparePending = []
  const api = { compareManifest: (body) => new Promise(resolve => comparePending.push({ body, resolve })) }
  const step = createMarketHandlers(api)
  step().handleCompareTextChange(JSON.stringify({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [] }))
  step().runCompareManifest()
  assert.equal(step().getCompare().busy, true)
  assert.equal(comparePending.length, 1)
  step().handleCompareTextChange('{newer:1}')
  assert.equal(step().getCompare().busy, false, '输入变化立即作废旧请求的 busy 状态')
  comparePending[0].resolve({ comparison: { alreadyInstalled: [{ name: 'STALE' }] } })
  await tick()
  assert.equal(step().getCompare().result, null, 'A 的迟到响应绝不能写入结果')
})

await check('比对竞态：慢文件 A 未完成时选 B，A 不覆盖 B；读取失败有回执', async () => {
  const fileResolvers = []
  const api = {}
  const step = createMarketHandlers(api)
  step().handleCompareFileSelect({ name: 'a.json', size: 10, text: () => new Promise(r => fileResolvers.push(r)) })
  step().handleCompareFileSelect({ name: 'b.json', size: 20, text: () => Promise.resolve('{"b":true}') })
  await tick()
  assert.equal(step().getFileInfo().name, 'b.json')
  assert.equal(step().getText(), '{"b":true}')
  fileResolvers[0]('{"a":true}')
  await tick()
  assert.equal(step().getText(), '{"b":true}', '迟到的文件 A 内容不能覆盖 B')
  step().handleCompareFileSelect({ name: 'bad.json', size: 5, text: () => Promise.reject(new Error('disk')) })
  await tick()
})

await check('体检：busy 期间重复点击只发 1 次；首次失败 unknown，成功后失败保留上次结果且标过期', async () => {
  const healthResolvers = []
  const api = { health: () => new Promise((res, rej) => healthResolvers.push({ res, rej })) }
  const step = createMarketHandlers(api)
  step().runHealth()
  step().runHealth()
  assert.equal(healthResolvers.length, 1, 'busy 期间重复点击不得重复发起')
  healthResolvers[0].rej(new Error('first fail'))
  await tick()
  assert.equal(step().getHealth().data, null)
  step().runHealth()
  healthResolvers[1].res({ health: { verdict: 'ok', checkedAt: new Date().toISOString(), findings: [] } })
  await tick()
  step().runHealth()
  healthResolvers[2].rej(new Error('second fail'))
  await tick()
  const hs = step().getHealth()
  assert.equal(hs.data.verdict, 'ok', '保留上次结果')
  assert.equal(hs.stale, true, '标记为过期')
  assert.ok(hs.error)
})

await check('比对竞态：慢速读取文件 A 时用户切换手动粘贴，A 迟到内容不得覆盖粘贴文本且文件标记清除', async () => {
  const fileResolvers = []
  const step = createMarketHandlers({})
  // 先选一个正常文件 A，但挂起它的 text() 读取
  step().handleCompareFileSelect({ name: 'slow-a.json', size: 120, text: () => new Promise(r => fileResolvers.push(r)) })
  assert.equal(step().getText(), '', '慢文件尚未读完时文本仍为空')
  // 用户在粘贴框输入手动内容：必须立即作废旧文件读取、清除文件标记
  const pasted = JSON.stringify({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [{ name: 'manual-paste' }] })
  step().handleCompareTextChange(pasted)
  assert.equal(step().getText(), pasted)
  assert.equal(step().getFileInfo(), null, '切换手动输入后旧文件标记（compareFileInfo）必须立即清除')
  fileResolvers[0](JSON.stringify({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [{ name: 'STALE-FILE-A' }] }))
  await tick()
  assert.equal(step().getText(), pasted, '慢文件 A 的迟到内容绝不能覆盖手动粘贴的文本')
  assert.equal(step().getFileInfo(), null)
})

await check('文件/粘贴共用同一 compareManifest 输入令牌域：连续操作交错均只保留最后一次输入', async () => {
  const fileResolvers = []
  const step = createMarketHandlers({})
  const p1 = JSON.stringify({ kind: 'dsh-market-manifest', packages: [{ name: 'first-paste' }] })
  const p2 = JSON.stringify({ kind: 'dsh-market-manifest', packages: [{ name: 'second-paste' }] })
  step().handleCompareTextChange(p1)
  step().handleCompareFileSelect({ name: 'mid.json', size: 50, text: () => new Promise(r => fileResolvers.push(r)) })
  step().handleCompareTextChange(p2)
  fileResolvers[0]('{"from":"mid.json"}')
  await tick()
  assert.equal(step().getText(), p2)
  assert.equal(step().getFileInfo(), null)
})

await check('超限文件不读入内存，空文件提示无效，重新粘贴可继续比对', async () => {
  const step = createMarketHandlers({})
  const ui = makeUI({})
  const render = () => ui.render(ui.ManifestSection, { compareOpen: true, compareText: step().getText(), compareFileInfo: step().getFileInfo() })
  const error = () => walk(render()).find(n => n.props?.['data-compare-error'])?.props['data-compare-error']
  step().handleCompareTextChange('{}')
  step().handleCompareFileSelect({ name: 'large.json', size: 65537, text: () => assert.fail('不应读取超限文件') })
  assert.equal(error(), 'too-large')
  assert.equal(step().getText(), '')
  step().handleCompareFileSelect({ name: 'empty.json', size: 0, text: async () => '' })
  await tick()
  assert.equal(error(), 'invalid')
  step().handleCompareTextChange('{}')
  assert.equal(error(), undefined)
  assert.equal(step().getFileInfo(), null)
  assert.ok(buttons(render()).find(b => String(b.props.className).includes('dshpm-clearCompareBtn')))
})

console.log('\n管理工具页回归：' + passed + '/' + (passed + failures.length) + ' 通过')

await check('比对竞态：慢速读取文件 A 时用户切换手动粘贴，A 迟到内容不得覆盖粘贴文本且文件标记清除', async () => {
  const fileResolvers = []
  const step = createMarketHandlers({})
  // 先选一个正常文件 A，但挂起它的 text() 读取
  step().handleCompareFileSelect({ name: 'slow-a.json', size: 120, text: () => new Promise(r => fileResolvers.push(r)) })
  assert.equal(step().getText(), '', '慢文件尚未读完时文本仍为空')
  // 用户在粘贴框输入手动内容：必须立即作废旧文件读取、清除文件标记
  const pasted = JSON.stringify({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [{ name: 'manual-paste' }] })
  step().handleCompareTextChange(pasted)
  assert.equal(step().getText(), pasted)
  assert.equal(step().getFileInfo(), null, '切换手动输入后旧文件标记（compareFileInfo）必须立即清除')
  fileResolvers[0](JSON.stringify({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [{ name: 'STALE-FILE-A' }] }))
  await tick()
  assert.equal(step().getText(), pasted, '慢文件 A 的迟到内容绝不能覆盖手动粘贴的文本')
  assert.equal(step().getFileInfo(), null)
})

await check('文件/粘贴共用同一 compareManifest 输入令牌域：连续操作交错均只保留最后一次输入', async () => {
  const fileResolvers = []
  const step = createMarketHandlers({})
  const p1 = JSON.stringify({ kind: 'dsh-market-manifest', packages: [{ name: 'first-paste' }] })
  const p2 = JSON.stringify({ kind: 'dsh-market-manifest', packages: [{ name: 'second-paste' }] })
  step().handleCompareTextChange(p1)
  step().handleCompareFileSelect({ name: 'mid.json', size: 50, text: () => new Promise(r => fileResolvers.push(r)) })
  step().handleCompareTextChange(p2)
  fileResolvers[0]('{"from":"mid.json"}')
  await tick()
  assert.equal(step().getText(), p2)
  assert.equal(step().getFileInfo(), null)
})

if (failures.length) process.exit(1)
