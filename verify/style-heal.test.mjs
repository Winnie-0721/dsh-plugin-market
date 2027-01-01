/**
 * 客户端样式生命周期回归（OPT-5：切到官方 meta.stylesheets，去掉 MutationObserver）。
 *
 * 官方 renderer（dsh-client-ui-renderer 的 DocumentStyles）读取模块的
 * meta().stylesheets，在模块活跃时挂载 <style data-plugin data-path>，
 * 模块禁用/替换/卸载时自动移除——样式生命周期归宿主托管，不再依赖手动观察器。
 *
 * 本测试断言：
 *  1. __ModuleLoader__.load 携带合法 meta().stylesheets，CSS 内容与样式表一致且非空；
 *  2. 加载与 apply 全程**不创建 MutationObserver**（去掉常驻 DOM 观察开销）；
 *  3. 手动节点 ensureStyles() 只在 renderer 托管样式不存在时兜底，幂等不重复挂；
 *  4. apply 正常注册 main 面板与 sidebar.panellist 入口。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const bundlePath = process.argv[2] ?? 'plugin-market/ui-market/lib/client.js'
const source = readFileSync(bundlePath, 'utf8')

function createDom() {
  const head = {
    children: [],
    appendChild(node) { node.parentNode = head; head.children.push(node); return node },
    removeChild(node) { const i = head.children.indexOf(node); if (i >= 0) head.children.splice(i, 1); node.parentNode = null; return node },
  }
  const document = {
    head,
    hidden: false,
    createElement(tag) { return { tagName: tag, id: '', textContent: '', parentNode: null, remove() { if (this.parentNode) this.parentNode.removeChild(this) } } },
    getElementById(id) { return head.children.find((n) => n.id === id) ?? null },
    querySelectorAll(sel) { return head.children.filter((n) => n.tagName === 'style' && (sel.includes('data-plugin') ? n.dataPlugin === 'deepseek-harness-market' : true)) },
  }
  const observers = []
  class MutationObserver {
    constructor(cb) { this.cb = cb; observers.push(this) }
    observe() {}
    disconnect() {}
  }
  return { document, head, MutationObserver, observers }
}

function createReact() {
  return {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useRef: (initial) => ({ current: initial }),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
  }
}

let passed = 0
function check(name, fn) { fn(); passed += 1; console.log(`  ✓ ${name}`) }

const dom = createDom()
globalThis.window = { __ModuleLoader__: { load(handoff) { globalThis.__handoff = handoff } } }
globalThis.document = dom.document
globalThis.MutationObserver = dom.MutationObserver
globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true, groups: [], items: [], page: { page: 1, pages: 1 }, catalog: {}, categories: [] }) })

new Function('window', 'document', 'MutationObserver', 'React', source)(globalThis.window, dom.document, dom.MutationObserver, null)
const handoff = globalThis.__handoff

check('__ModuleLoader__.load 携带 meta().stylesheets 且 CSS 非空完整', () => {
  assert.ok(handoff && typeof handoff === 'object', '应调用 load 注册')
  assert.equal(handoff.id, 'dsh-market-ui')
  assert.equal(typeof handoff.meta, 'function', '应提供 meta() 元信息函数')
  const meta = handoff.meta()
  const sheets = meta && meta.stylesheets
  assert.ok(sheets && typeof sheets === 'object', 'meta().stylesheets 必须是对象')
  const entries = Object.entries(sheets)
  assert.ok(entries.length >= 1, '至少有一张样式表')
  const css = entries[0][1].text({ asset: (x) => x })
  assert.equal(typeof css, 'string')
  assert.ok(css.length > 10000, 'CSS 长度应完整（不是空壳）')
  assert.ok(css.includes('.dshpm-root'), 'CSS 应包含市场根类名')
})

check('加载与物化全程不创建 MutationObserver', () => {
  assert.equal(dom.observers.length, 0, 'factory 物化阶段不得创建 MutationObserver')
})

const react = createReact()
const exportsObject = handoff.factory((spec) => {
  if (spec === 'react') return react
  throw new Error('unexpected require: ' + spec)
})

check('factory 物化不创建 MutationObserver、也不手动抢挂样式', () => {
  assert.equal(dom.observers.length, 0)
  assert.equal(dom.head.children.filter((n) => n.id === 'deepseek-harness-market-style').length, 0, '主路径交给 meta.stylesheets，物化时不重复手动挂')
})

const registrations = []
const slots = {
  inject(key, factory) { registrations.push(key); factory() },
  register(options, component) { return ((slots.entries ??= []).push({ options, component }), () => {}) },
}
const ctx = {
  get: (name) => (name === 'slots' ? slots : undefined),
  effect: (fn) => { fn(); return () => {} },
  on: () => {},
  slots,
}

check('apply 注册席位且无 MutationObserver、无重复手动样式节点', () => {
  exportsObject.apply(ctx)
  assert.ok(registrations.includes('plugins.tab') && registrations.includes('plugins.bundle.config') && registrations.includes('plugins.add.actions'))
  assert.equal(dom.observers.length, 0, 'apply 后仍不得有 MutationObserver')
  const manual = dom.head.children.filter((n) => n.id === 'deepseek-harness-market-style')
  assert.ok(manual.length <= 1, '兜底节点至多一个（幂等）')
})

check('renderer 托管样式已在 head 时，ensureStyles 不再挂手动副本', () => {
  dom.head.children.length = 0
  const managed = { tagName: 'style', id: '', dataPlugin: 'deepseek-harness-market', textContent: 'managed' }
  dom.head.appendChild(managed)
  exportsObject.apply(ctx)
  assert.equal(dom.head.children.length, 1, '已有托管样式时不应再挂 id 兜底节点')
  assert.equal(dom.head.children[0], managed)
})

console.log(`\n样式生命周期回归：${passed}/5 通过`)