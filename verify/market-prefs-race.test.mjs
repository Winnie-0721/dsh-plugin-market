/**
 * MARKET-PREF-01 设置保存竞态回归：
 * 用带状态 React hooks 模拟的 vm 沙箱加载 lib/client-settings.js，验证：
 *  1) readStatusPrefs 未完成前 Switch/select 处于 disabled 且不发送 POST（即使直接触发 onClick/onChange）；
 *  2) save 只提交变更字段（channel 清空传 null），最后一扇门预检仍生效；
 *  3) 连续快速操作进入串行队列，服务端响应/单笔失败不会把旧状态覆盖回去；
 *  4) 只在服务端确认成功后广播 PREFS_EVENT，失败不广播回滚；
 *  5) 同一 window 下多个面板实例通过 PREFS_EVENT 同步，卸载后移除监听、不循环广播。
 *
 * 用法：node verify/market-prefs-race.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync('plugin-market/lib/client-settings.js', 'utf8')
const PREFS_EVENT = 'deepseek-harness-market:prefs-changed'

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))
async function flush() { for (let i = 0; i < 8; i += 1) await tick(0) }

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function okPrefs(marketPrefs) { return { json: async () => ({ ok: true, marketPrefs }) } }
function mergePrefs(server, patch) {
  const next = { pluginsTab: server.pluginsTab, sidebarEntry: server.sidebarEntry }
  if (server.channel !== undefined) next.channel = server.channel
  if (typeof patch.pluginsTab === 'boolean') next.pluginsTab = patch.pluginsTab
  if (typeof patch.sidebarEntry === 'boolean') next.sidebarEntry = patch.sidebarEntry
  if (Object.prototype.hasOwnProperty.call(patch, 'channel')) {
    if (patch.channel === null) delete next.channel
    else next.channel = patch.channel
  }
  if (!next.pluginsTab && !next.sidebarEntry) return { ok: false, marketPrefs: server }
  return { ok: true, marketPrefs: next }
}

function createSandboxEnv(onFetch) {
  const listeners = new Map()
  let handoff = null
  const fetchCalls = []
  const broadcasts = []
  const fakeWindow = {
    __ModuleLoader__: { load(d) { handoff = d } },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { if (listeners.has(type)) listeners.get(type).delete(fn) },
    dispatchEvent(ev) {
      if (ev.type === PREFS_EVENT) broadcasts.push(ev.detail)
      for (const fn of Array.from(listeners.get(ev.type) || [])) fn(ev)
      return true
    }
  }
  function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail }
  const sandbox = {
    window: fakeWindow,
    navigator: { language: 'zh-CN' },
    CustomEvent,
    Promise,
    console,
    setTimeout,
    clearTimeout,
    fetch: (url, opts) => {
      fetchCalls.push({ url, opts, body: opts && opts.body ? JSON.parse(opts.body) : null })
      return onFetch(url, opts, fetchCalls)
    }
  }
  vm.createContext(sandbox)
  new vm.Script(source).runInContext(sandbox)

  function mountPanel() {
    const hookCells = []
    const effectCells = []
    let cursor = 0
    let effectCursor = 0
    const ReactMock = {
      createElement(tag, props, ...children) {
        return { tag, props: props || {}, children }
      },
      useState(initial) {
        const i = cursor++
        if (!(i in hookCells)) hookCells[i] = { value: typeof initial === 'function' ? initial() : initial }
        const cell = hookCells[i]
        return [cell.value, (next) => { cell.value = typeof next === 'function' ? next(cell.value) : next }]
      },
      useRef(initial) {
        const i = cursor++
        if (!(i in hookCells)) hookCells[i] = { current: initial }
        return hookCells[i]
      },
      useEffect(fn, deps) {
        const i = effectCursor++
        const prev = effectCells[i]
        const changed = !prev || !deps || prev.deps === undefined || prev.deps.length !== deps.length || deps.some((d, k) => !Object.is(d, prev.deps[k]))
        if (changed) effectCells[i] = { deps, cleanup: prev && prev.cleanup, nextEffect: fn }
      }
    }
    const mod = handoff.factory((id) => { if (id === 'react') return ReactMock; throw new Error('unexpected require: ' + id) })
    const regs = []
    mod.apply({
      get(n) { return n === 'slots' ? { inject(k, f) { f(); return () => {} }, register(o, c) { regs.push({ o, c }); return () => {} } } : undefined },
      effect(fn) { fn() }
    })
    const slotRender = regs.find((r) => r.o.name === 'plugins.bundle.config').c
    const Component = slotRender({ view: 'page' }).tag
    function render() {
      cursor = 0
      effectCursor = 0
      const tree = Component()
      for (const cell of effectCells) {
        if (cell && cell.nextEffect) {
          const fn = cell.nextEffect
          cell.nextEffect = null
          if (typeof cell.cleanup === 'function') cell.cleanup()
          const cleanup = fn()
          cell.cleanup = typeof cleanup === 'function' ? cleanup : null
        }
      }
      return tree
    }
    function controls() {
      const tree = render()
      const rows = tree.children.filter((c) => c && c.props && c.props.className === 'dshpm-configRow')
      const tabEl = rows[0].children[1]
      const sideEl = rows[1].children[1]
      return {
        tab: tabEl.tag(tabEl.props),
        side: sideEl.tag(sideEl.props),
        channel: rows[2].children[1],
        notice: tree.children.find((c) => c && c.props && c.props.style && c.props.style.color) || null
      }
    }
    render()
    return {
      controls,
      unmount() { for (const c of effectCells) if (c && typeof c.cleanup === 'function') { c.cleanup(); c.cleanup = null } }
    }
  }
  return { mountPanel, fetchCalls, getBroadcasts: () => broadcasts, listenerCount: () => (listeners.get(PREFS_EVENT) || new Set()).size }
}

let passed = 0
const failures = []
async function check(name, fn) {
  try { await fn(); passed += 1; console.log(`  ✓ ${name}`) }
  catch (error) { failures.push({ name, message: error.stack || error.message }); console.log(`  ✗ ${name}\n      ${error.message}`) }
}

console.log('\n[market-prefs-race] client-settings.js 保存竞态与跨面板同步')

await check('初始加载完成前：开关/下拉 disabled，点击与变更均不发送 POST', async () => {
  const statusGate = deferred()
  const env = createSandboxEnv(async (url) => {
    assert.equal(url, '/plugin-market/status')
    return okPrefs(await statusGate.promise)
  })
  const panel = env.mountPanel()
  let c = panel.controls()
  assert.equal(c.tab.props.disabled, true, 'Switch 支持 disabled 且加载前为 true')
  assert.equal(c.side.props.disabled, true)
  assert.equal(c.channel.props.disabled, true)
  c.tab.props.onClick()
  c.side.props.onClick()
  c.channel.props.onChange({ target: { value: 'beta' } })
  await flush()
  assert.equal(env.fetchCalls.filter((x) => x.url.endsWith('/market-prefs')).length, 0, '加载完成前绝不 POST')
  statusGate.resolve({ pluginsTab: false, sidebarEntry: true, channel: 'dev' })
  await flush()
  c = panel.controls()
  assert.equal(c.tab.props['aria-checked'], 'false', '加载服务端真实 pluginsTab=false 而非硬编码 true')
  assert.equal(c.side.props['aria-checked'], 'true')
  assert.equal(c.channel.props.value, 'dev')
  assert.equal(c.tab.props.disabled, false)
  assert.equal(c.side.props.disabled, false)
  assert.equal(c.channel.props.disabled, false)
})

await check('单字段 patch：只提交变更字段（不夹带陈旧开关与 channel），channel 清空传 null', async () => {
  let server = { pluginsTab: false, sidebarEntry: true, channel: 'beta' }
  const env = createSandboxEnv(async (url, opts) => {
    if (url === '/plugin-market/status') return okPrefs(server)
    return okPrefs(mergePrefs(server, JSON.parse(opts.body)).marketPrefs)
  })
  const panel = env.mountPanel()
  await flush()
  const bodies = []
  // 开启 pluginsTab 的同时把侧边栏关掉（合法：tab 为 true）
  panel.controls().side.props.onClick() // 侧栏 true -> false；此时 tab=false 会触发最后一扇门预检！
  await flush()
  assert.equal(env.fetchCalls.filter((x) => x.url.endsWith('/market-prefs')).length, 0, '最后一扇门预检拦截：不能两个都关')
  panel.controls().tab.props.onClick() // pluginsTab false -> true
  await flush()
  panel.controls().side.props.onClick() // sidebarEntry true -> false
  await flush()
  panel.controls().channel.props.onChange({ target: { value: '' } })
  await flush()
  for (const call of env.fetchCalls.filter((x) => x.url.endsWith('/market-prefs'))) bodies.push(call.body)
  assert.deepEqual(bodies[0], { pluginsTab: true })
  assert.deepEqual(bodies[1], { sidebarEntry: false })
  assert.deepEqual(bodies[2], { channel: null })
})

await check('快速连续操作进入串行队列：不乐观广播，服务端确认后广播，最终与最后一次确认一致', async () => {
  let server = { pluginsTab: true, sidebarEntry: true }
  const postGates = []
  const env = createSandboxEnv((url, opts) => {
    if (url === '/plugin-market/status') return Promise.resolve(okPrefs(server))
    const gate = deferred()
    postGates.push({ gate, patch: JSON.parse(opts.body) })
    return gate.promise
  })
  const panel = env.mountPanel()
  await flush()
  assert.equal(postGates.length, 0)
  panel.controls().tab.props.onClick()   // 1: pluginsTab -> false（当前 side=true 合法）
  panel.controls().side.props.onClick()  // 2: 基于已排队操作（tab=false, side=true）再关 side 应被预检拦截？看这里：side 变为 false 时 tab=false -> 拦截！
  panel.controls().channel.props.onChange({ target: { value: 'beta' } }) // 3: channel -> beta
  panel.controls().channel.props.onChange({ target: { value: 'dev' } })  // 4: channel -> dev
  await tick()
  assert.equal(postGates.length, 1, '第一笔未完成时后续请求排队，不并发发出')
  assert.equal(env.getBroadcasts().length, 0, '未确认前不广播乐观状态')
  // 完成第 1 笔
  postGates[0].gate.resolve(okPrefs(mergePrefs(server, postGates[0].patch).marketPrefs))
  await flush()
  assert.equal(postGates.length, 2, '前一笔完成后按顺序发下一笔')
  assert.deepEqual(postGates[1].patch, { channel: 'beta' })
  assert.equal(env.getBroadcasts().length, 1)
  assert.equal(env.getBroadcasts()[0].pluginsTab, false)
  assert.equal(env.getBroadcasts()[0].sidebarEntry, true)
  // 完成第 2 笔与第 3 笔
  server = mergePrefs(server, postGates[0].patch).marketPrefs
  postGates[1].gate.resolve(okPrefs(mergePrefs(server, postGates[1].patch).marketPrefs))
  await flush()
  assert.equal(postGates.length, 3)
  assert.deepEqual(postGates[2].patch, { channel: 'dev' })
  server = mergePrefs(server, postGates[1].patch).marketPrefs
  postGates[2].gate.resolve(okPrefs(mergePrefs(server, postGates[2].patch).marketPrefs))
  await flush()
  assert.equal(env.getBroadcasts().length, 3)
  const last = env.getBroadcasts()[2]
  assert.deepEqual({ ...last }, { pluginsTab: false, sidebarEntry: true, channel: 'dev' })
  const c = panel.controls()
  assert.equal(c.tab.props['aria-checked'], 'false')
  assert.equal(c.side.props['aria-checked'], 'true')
  assert.equal(c.channel.props.value, 'dev')
})

await check('连续点击同一开关（true->false->true）按顺序提交并收敛到最终值', async () => {
  let server = { pluginsTab: true, sidebarEntry: true }
  const gates = []
  const env = createSandboxEnv((url, opts) => {
    if (url === '/plugin-market/status') return Promise.resolve(okPrefs(server))
    const g = deferred()
    gates.push({ g, patch: JSON.parse(opts.body) })
    return g.promise
  })
  const panel = env.mountPanel()
  await flush()
  // 注意：aria-checked 在本地是乐观展示还是未确认展示？save 中 update(next) 更新了本地显示值。
  panel.controls().tab.props.onClick()
  panel.controls().tab.props.onClick()
  panel.controls().tab.props.onClick()
  await tick()
  for (let i = 0; i < 3; i += 1) {
    assert.equal(gates.length, i + 1, '串行提交第 ' + i + ' 笔')
    server = mergePrefs(server, gates[i].patch).marketPrefs
    gates[i].g.resolve(okPrefs(server))
    await flush()
  }
  assert.deepEqual(gates.map((x) => x.patch.pluginsTab), [false, true, false])
  assert.equal(panel.controls().tab.props['aria-checked'], 'false')
})

await check('单笔保存失败：回滚到之前已确认状态且不广播回滚、提示 notice.prefsFailed，后续队列继续', async () => {
  let server = { pluginsTab: true, sidebarEntry: true, channel: 'stable' }
  const gates = []
  const env = createSandboxEnv((url, opts) => {
    if (url === '/plugin-market/status') return Promise.resolve(okPrefs(server))
    const g = deferred()
    gates.push({ g, patch: JSON.parse(opts.body) })
    return g.promise
  })
  const panel = env.mountPanel()
  await flush()
  panel.controls().channel.props.onChange({ target: { value: 'beta' } }) // 第 1 笔：将失败
  panel.controls().channel.props.onChange({ target: { value: 'dev' } })  // 第 2 笔：成功
  await tick()
  assert.equal(gates.length, 1)
  gates[0].g.reject(new Error('network down'))
  await flush()
  assert.equal(gates.length, 2, '失败后继续处理后续写入')
  assert.equal(env.getBroadcasts().length, 0, '失败回滚不广播')
  let c = panel.controls()
  assert.equal(c.channel.props.value, 'dev', '失败后保留后续待确认操作的本地叠加值')
  assert.ok(c.notice && String(c.notice.children[0]).includes('保存插件市场设置失败'), '提示 prefsFailed')
  server = mergePrefs(server, gates[1].patch).marketPrefs
  gates[1].g.resolve(okPrefs(server))
  await flush()
  assert.equal(env.getBroadcasts().length, 1, '只有确认成功的那一笔广播')
  assert.equal(panel.controls().channel.props.value, 'dev')
})

await check('跨面板同步：另一面板确认后广播 PREFS_EVENT，本面板更新且不二次广播；卸载后移除监听', async () => {
  let server = { pluginsTab: true, sidebarEntry: true, channel: 'stable' }
  const env = createSandboxEnv(async (url, opts) => {
    if (url === '/plugin-market/status') return okPrefs(server)
    const patch = JSON.parse(opts.body)
    const merged = mergePrefs(server, patch)
    server = merged.marketPrefs
    return okPrefs(server)
  })
  const a = env.mountPanel()
  const b = env.mountPanel()
  await flush()
  assert.equal(env.listenerCount(), 2, '两个面板都订阅 PREFS_EVENT')
  a.controls().channel.props.onChange({ target: { value: 'beta' } })
  await flush()
  assert.equal(b.controls().channel.props.value, 'beta', 'B 收到 A 的确认广播并同步')
  assert.equal(env.getBroadcasts().length, 1, 'B 收到广播只 setPrefs 不再 broadcast，无循环广播')
  b.unmount()
  assert.equal(env.listenerCount(), 1, '卸载后移除 window 监听')
  a.controls().channel.props.onChange({ target: { value: 'dev' } })
  await flush()
  assert.equal(b.controls().channel.props.value, 'beta', 'B 卸载后不再响应广播')
})

await check('初次加载 /status 失败：提示错误并提供重试按钮，重试成功后解除禁用且不广播', async () => {
  let attempts = 0
  const env = createSandboxEnv(async (url) => {
    assert.equal(url, '/plugin-market/status')
    attempts += 1
    if (attempts === 1) return { json: async () => ({ ok: false }) }
    return okPrefs({ pluginsTab: false, sidebarEntry: true, channel: 'beta' })
  })
  const panel = env.mountPanel()
  await flush()
  let c = panel.controls()
  assert.equal(attempts, 1)
  assert.equal(c.tab.props.disabled, true)
  assert.ok(c.notice, '初次加载失败必须显示提示条')
  assert.ok(String(c.notice.children[0]).includes('读取插件市场设置失败'))
  const retryBtn = c.notice.children.find((ch) => ch && ch.props && ch.props.className === 'dshpm-retryLoadBtn')
  assert.ok(retryBtn, '提示条内包含重试按钮')
  assert.equal(retryBtn.props.disabled, false)
  // 重试进行中防连点
  retryBtn.props.onClick()
  await flush()
  c = panel.controls()
  assert.equal(attempts, 2, '点击重试触发第二次 /status 请求')
  assert.equal(c.tab.props.disabled, false, '重试成功后开关解除禁用')
  assert.equal(c.tab.props['aria-checked'], 'false')
  assert.equal(c.notice, null, '重试成功后错误提示消失')
  assert.equal(env.getBroadcasts().length, 0, '初次加载/重试不对外广播')
  panel.unmount()
})

if (failures.length > 0) {
  console.log(`\nmarket-prefs-race：${passed}/${passed + failures.length} 通过`)
  process.exit(1)
}
console.log(`\nmarket-prefs-race：${passed}/${passed} 全通过`)

