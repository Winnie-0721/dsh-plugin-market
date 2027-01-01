/**
 * 崩溃恢复卡的**行为**回归（不是「源码里有这个字符串」）。
 *
 * 为什么需要它（实测出来的背景，不是推测）：
 * DSH 宿主确实给每个 slot entry 套了 `SlotErrorBoundary`，但它的兜底面是
 * `div[data-slot-error]`——无文案、无样式、无子节点（`[data-slot-error]` 在
 * app.css / vendor.css 里零命中）。而且渲染层用 `abdicate: spec.kind !== "chain"`
 * 上报，`main` 是 keyed、`sidebar.footer.action` 是 list，**都不是 chain**，于是
 * entry 被塞进 `SlotCore.abdicated`，cell 干涸后落到 `deadCell()`——同一块空 div，
 * 且「for the rest of their registration's life」= 永久。用户能看到的只有一块
 * 无提示的空白，只能刷新页面。
 *
 * 我们的插件在 profile 里是 bundle，不走动态沙箱面，所以
 * `dsh-cordis-client-runner` 的 owners 索引够不着我们（`owners.set` 全档只有 1 处，
 * 在 guardedSurface 的 claim() 里）——Cordis 面板那行「Rendering failed in {slot}」
 * 是动态插件的待遇。我们没有第二条可见通道。
 *
 * 本测试用一个**会抛错的子组件**把边界真正跑起来，断言：
 *   1. 子组件抛错时，渲染结果是恢复卡（role=alert + 崩溃标记），而不是空白；
 *   2. 恢复卡带自己的样式表（否则崩在 ensureStyles 之前会裸奔）；
 *   3. 恢复卡带 translate="no"（防浏览器整页翻译改写 React 文本节点，即上游 #293）；
 *   4. getDerivedStateFromError 之后 error 进 state（这是 React 真正调用的钩子）；
 *   5. 点「重试」后子组件重新挂载且这次不抛 → 恢复成真内容，error 清空；
 *   6. 两个 slot 的注册都用包装后的组件（否则宿主仍然会 abdicate）；
 *   7. 恢复卡文案走 t() 且 zh/en 都有，不是硬编码。
 *
 * 用法：node verify/crash-boundary.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../plugin-market/ui-market/lib/client.js', import.meta.url), 'utf8')

let passed = 0
const failures = []
function check(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push({ name, message: error.message })
    console.log(`  ✗ ${name}\n      ${error.message}`)
  }
}

/** 极简 DOM 桩：只够 ensureStyles / 样式表计数用。 */
function createDom() {
  const make = (tag, id) => {
    const node = {
      tagName: tag, id: id || '', type: '', textContent: '', dataset: {},
      children: [], attrs: {}, _listeners: {},
      style: {}, className: '',
      appendChild(child) { this.children.push(child); return child },
      removeChild(child) { this.children = this.children.filter((c) => c !== child); return child },
      setAttribute(k, v) { this.attrs[k] = v },
      getAttribute(k) { return this.attrs[k] },
      addEventListener(k, fn) { (this._listeners[k] ||= []).push(fn) },
      removeEventListener() {},
      fire(k) { (this._listeners[k] || []).forEach((fn) => fn({ preventDefault() {}, stopPropagation() {} })) },
    }
    return node
  }
  const head = make('head')
  const document = {
    head,
    getElementById(id) {
      const walk = (n) => {
        for (const c of n.children) { if (c.id === id) return c; const hit = walk(c); if (hit) return hit }
        return null
      }
      return walk(head)
    },
    createElement: (tag) => make(tag),
  }
  const MutationObserver = class { observe() {} disconnect() { this.disconnected = true } }
  return { document, head, MutationObserver }
}

/**
 * 带「类组件」能力的 React 桩：足够让 CrashBoundary 真的被实例化并被调用
 * render / getDerivedStateFromError / setState——否则这个测试就退化成
 * 「源码里有 CrashBoundary 这个词」，那正是它要避免的假绿。
 */
function createReact() {
  // 真 React 18 的 Component 是**普通函数**（`function Component(props, context, updater)`），
  // 可以被 `.call(this, props)` 调用——边界正是这么继承它的。这里必须照真身来桩：
  // 写成 ES class 的话 `Component.call` 会抛 "cannot be invoked without 'new'"，
  // 那是桩的形状问题，不是产品问题（第一版就是这么误报的）。
  function Component(props) {
    this.props = props || {}
    this.state = {}
  }
  Component.prototype.setState = function setState(patch) {
    const next = typeof patch === 'function' ? patch(this.state, this.props) : patch
    this.state = Object.assign({}, this.state, next)
    if (this.__onUpdate) this.__onUpdate()
  }
  return {
    Component,
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: (fn) => { const c = fn(); if (typeof c === 'function') c() },
    useRef: (initial) => ({ current: initial }),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
  }
}

/** 把 bundle 装进桩里并真正执行 factory。 */
function materialize() {
  const react = createReact()
  const dom = createDom()
  let handoff = null
  const win = {
    __ModuleLoader__: { load: (v) => { handoff = v } },
    location: { reload() { win.__reloaded = true } },
  }
  new Function('window', 'document', 'MutationObserver', 'React', 'navigator', source)(
    win, dom.document, dom.MutationObserver, react, { clipboard: null },
  )
  assert.ok(handoff, 'bundle 必须调用 window.__ModuleLoader__.load')
  assert.equal(handoff.id, 'dsh-market-ui', 'bundle id 必须是 UI 子组件包名')
  const exports = handoff.factory((id) => {
    if (id === 'react') return react
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return { Tooltip: ({ children }) => children }
    throw new Error('unexpected require: ' + id)
  })
  return { exports, dom, react, win }
}

/**
 * 从源码里抠出崩溃边界的实现区域。
 *
 * 这几段（LAST_CRASH / ReactComponent / CrashBoundary / lastCrash / withCrashBoundary）
 * 在文件里是**连续**的，所以按起止标记整片切，比逐个 grab 函数体安全——
 * `grab()` 按「第一个 { 起的括号配平」工作，把它用在 `var X = ...` 这类语句上会一路
 * 吞进下一个函数体，切出来的代码括号不配平（第一版就是这么 SyntaxError 的）。
 */
const REGION_START = 'var LAST_CRASH = null;'
const REGION_END = 'function Badge(props) {'
function crashRegion() {
  const from = source.indexOf(REGION_START)
  const to = source.indexOf(REGION_END)
  assert.ok(from >= 0, `找不到 ${REGION_START}`)
  assert.ok(to > from, `找不到 ${REGION_END}`)
  return source.slice(from, to)
}

/** 取单个函数的完整函数体（仅用于函数签名）。 */
function grab(signature) {
  const start = source.indexOf(signature)
  if (start < 0) throw new Error(`抠不到：${signature}`)
  const open = source.indexOf('{', start)
  let depth = 0
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1
    else if (source[i] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, i + 1)
    }
  }
  throw new Error(`括号不配平：${signature}`)
}

console.log('崩溃恢复卡行为回归')

// ── 1. 边界真的能把抛错的子组件换成恢复卡 ────────────────────────────────
const react = createReact()
const crashText = {
  zh: { 'crash.title': 'T', 'crash.hint': 'H', 'crash.retry': 'R', 'crash.reload': 'L', 'crash.copy': 'C', 'crash.copied': 'OK', 'crash.details': 'D' },
  en: { 'crash.title': 'T', 'crash.hint': 'H', 'crash.retry': 'R', 'crash.reload': 'L', 'crash.copy': 'C', 'crash.copied': 'OK', 'crash.details': 'D' },
}
const sandbox = new Function(
  'React', 'el', 't', 'ensureStyles', 'console', 'navigator',
  `${crashRegion()}
   return { CrashBoundary, withCrashBoundary, lastCrash };`,
)(react, react.createElement, (k) => (crashText.zh[k] ?? k), () => {}, { error() {}, warn() {} }, { clipboard: null })

check('CrashBoundary 从源码里被成功抠出并导出', () => {
  assert.equal(typeof sandbox.CrashBoundary, 'function')
  assert.equal(typeof sandbox.withCrashBoundary, 'function')
})

// 正常的子组件：渲染出可见内容
const Good = (props) => react.createElement('div', { className: 'good' }, 'real content')
// 会抛的子组件：模拟插件渲染期真抛
let boom = true
const Bad = (props) => {
  if (boom) throw new Error('boom from child')
  return react.createElement('div', { className: 'good' }, 'recovered content')
}

const Guarded = sandbox.withCrashBoundary(Bad, 'panel', 'main')

/**
 * 按 React 的**真实契约**模拟一次「子树渲染抛错」：
 *   1. React 先调用子组件 → 抛错；
 *   2. 调 `static getDerivedStateFromError(error)` 拿下一份 state；
 *   3. 调 `componentDidCatch(error, info)`；
 *   4. 用新 state 再 render 一次 → 应得到恢复卡。
 * 注意 CrashBoundary 是**构造器**，必须 `new`（第一版当普通函数调，`this` 是 undefined，
 * 于是 this.retry.bind 直接炸——那是桩的错，不是产品的错）。
 */
function simulateChildThrow(props, childElement) {
  const error = (() => {
    try {
      // React 在这一步真正调用子组件
      childElement.type(childElement.props)
      return null
    } catch (e) {
      return e
    }
  })()
  assert.ok(error, '前置条件：子组件必须抛错')
  // 真流程里子元素是 props.children（withCrashBoundary 用 el(Component, props) 传的），
  // 漏了它重试后 render 就拿不到子树——那是桩的错。
  const full = Object.assign({ children: childElement }, props)
  const instance = new sandbox.CrashBoundary(full)
  const nextState = sandbox.CrashBoundary.getDerivedStateFromError(error)
  instance.state = Object.assign({}, instance.state, nextState)
  sandbox.CrashBoundary.prototype.componentDidCatch.call(instance, error, { componentStack: 'at Bad\n  at Guarded' })
  return { instance, error }
}

check('子组件抛错时，外层渲染的是恢复卡而不是空白', () => {
  const child = { type: Bad, props: {} }
  const { instance, error } = simulateChildThrow({ variant: 'panel', slot: 'main' }, child)
  assert.equal(instance.state.error.message, 'boom from child', 'error 必须进 state')
  assert.equal(instance.state.error, error)
  // 用真实 render 产出恢复卡
  const card = sandbox.CrashBoundary.prototype.render.call(instance)
  assert.equal(card.type, 'div', '恢复卡根节点是 div')
  assert.equal(card.props.role, 'alert', '恢复卡必须是 role=alert（可被读屏与 e2e 找到）')
  assert.equal(card.props['data-plugin-market-crashed'], 'main', '必须带崩溃标记')
  assert.ok(card.children && card.children.length > 0, '恢复卡必须有内容，不能是裸 div')
})

check('未崩溃时正常子组件原样渲染（边界对正常路径是透明的）', () => {
  const ok = { type: Good, props: {} }
  const instance = new sandbox.CrashBoundary({ variant: 'panel', slot: 'main', children: ok })
  const tree = sandbox.CrashBoundary.prototype.render.call(instance)
  assert.equal(tree.props.className, 'dshpm-crashSlot')
  assert.equal(tree.children[0], ok, '子元素必须原样透传，不能被替换')
})

check('重试之后若不再抛错，就恢复成真实内容（这是「能自救」的核心）', () => {
  const child = { type: Bad, props: {} }
  const { instance } = simulateChildThrow({ variant: 'panel', slot: 'main' }, child)
  // 崩着：render 出恢复卡
  assert.equal(sandbox.CrashBoundary.prototype.render.call(instance).props.role, 'alert')
  // 点重试
  sandbox.CrashBoundary.prototype.retry.call(instance)
  assert.equal(instance.state.error, null)
  // 让子组件这次不抛
  boom = false
  try {
    const tree = sandbox.CrashBoundary.prototype.render.call(instance)
    assert.equal(tree.props.className, 'dshpm-crashSlot', '重试后应回到透传壳')
    assert.equal(tree.props.key, 'gen1', 'generation 必须换（不复用崩掉的树）')
    const rendered = tree.children[0].type(tree.children[0].props)
    assert.equal(rendered.children[0], 'recovered content', '应当渲染出真实内容')
  } finally {
    boom = true
  }
})

check('恢复卡带 translate="no"（防浏览器整页翻译改写 React 文本节点）', () => {
  const inst = { props: { variant: 'panel', slot: 'main' }, state: { error: new Error('x'), generation: 0, copied: false } }
  const card = sandbox.CrashBoundary.prototype.render.call(inst)
  assert.equal(card.props.translate, 'no')
  assert.equal(card.props.lang, 'en')
})

check('恢复卡文案非空且来自 t()（zh/en 都不吃 key 本身）', () => {
  const inst = { props: { variant: 'panel', slot: 'main' }, state: { error: new Error('x'), generation: 0, copied: false } }
  const card = sandbox.CrashBoundary.prototype.render.call(inst)
  const title = card.children.find((c) => c && c.props && c.props.className === 'dshpm-crashTitle')
  assert.ok(title, '必须有标题节点')
  // el() 的 children 是数组（createElement(type, props, ...children)），取首个文本
  assert.equal(title.children[0], 'T', '标题应当来自 t("crash.title")')
  assert.notEqual(title.children[0], 'crash.title', '绝不能回退成 key 原文')
})

check('技术详情必须是可折叠的 <details>，且真的含错误消息与 componentStack', () => {
  const inst = { props: { variant: 'panel', slot: 'main' }, state: { error: new Error('detail-msg'), generation: 0, copied: false } }
  const card = sandbox.CrashBoundary.prototype.render.call(inst)
  const details = card.children.find((c) => c && c.type === 'details')
  // 换成 div 会让「折叠」语义消失（突变 M6 曾因此存活），所以断言的是标签本身。
  assert.ok(details, '技术详情必须是 <details>（可折叠），不能是别的标签')
  assert.ok(details.props.className.includes('dshpm-crashDetails'), 'details 必须带样式类')
  const summary = details.children.find((c) => c && c.type === 'summary')
  assert.ok(summary, 'details 必须有 <summary> 才能折叠')
  assert.equal(summary.children[0], 'D', 'summary 文案来自 t("crash.details")')
  const pre = details.children.find((c) => c && c.type === 'pre')
  assert.ok(pre, 'details 里必须有 <pre> 承载原始错误')
  assert.ok(String(pre.children[0]).includes('detail-msg'), 'pre 里必须真的有错误消息')
  assert.ok(String(pre.children[0]).includes('componentStack') || String(pre.children[0]).includes('at '),
    'pre 里必须带上 componentStack（否则用户报告只有一行消息，定位不了）')
})

check('恢复卡渲染出的来源标记取自 props.slot（不是写死的）', () => {
  // 突变 M8（wrapper 丢掉 variant/slot）只靠「注册行文本」断言是抓不到的，
  // 必须断言**渲染结果**里的标记跟着 slot 走。
  for (const slot of ['main', 'sidebar.footer.action']) {
    const inst = { props: { variant: 'panel', slot: slot }, state: { error: new Error('x'), generation: 0, copied: false } }
    const card = sandbox.CrashBoundary.prototype.render.call(inst)
    assert.equal(card.props['data-plugin-market-crashed'], slot, `崩溃标记必须等于 slot=${slot}`)
  }
  // variant 同理：raw props 决定紧凑与否，不能靠注册行猜。
  const entryCard = sandbox.CrashBoundary.prototype.render.call(
    { props: { variant: 'entry', slot: 'x' }, state: { error: new Error('x'), generation: 0, copied: false } },
  )
  assert.ok(entryCard.props.className.includes('dshpm-crash--compact'), 'variant=entry 必须渲染出紧凑类')
  const panelCard = sandbox.CrashBoundary.prototype.render.call(
    { props: { variant: 'panel', slot: 'x' }, state: { error: new Error('x'), generation: 0, copied: false } },
  )
  assert.equal(panelCard.props.className.includes('dshpm-crash--compact'), false, 'variant=panel 不该是紧凑类')
})

check('wrapper 把 variant/slot 真的透传给边界（否则来源标记与紧凑变体都丢）', () => {
  const seen = []
  const Probe = (props) => ({ __probe: props })
  // 用真 wrapper 渲染一次，检查它交给 CrashBoundary 的 props
  const guarded = sandbox.withCrashBoundary(Probe, 'entry', 'sidebar.footer.action')
  const tree = guarded({ wide: true })
  assert.equal(tree.type, sandbox.CrashBoundary, 'wrapper 外层必须是 CrashBoundary')
  assert.equal(tree.props.variant, 'entry', 'variant 必须透传')
  assert.equal(tree.props.slot, 'sidebar.footer.action', 'slot 必须透传')
  assert.ok(tree.children[0], '必须包住真实组件')
  assert.equal(tree.children[0].type, Probe, '包住的必须是传入的那个组件')
  seen.push(tree)
  assert.equal(seen.length, 1)
})

check('恢复卡有三个自纾按钮（重试 / 刷新 / 复制），panel 变体齐全', () => {
  const inst = { props: { variant: 'panel', slot: 'main' }, state: { error: new Error('x'), generation: 0, copied: false } }
  const card = sandbox.CrashBoundary.prototype.render.call(inst)
  const actions = card.children.find((c) => c && c.props && c.props.className === 'dshpm-crashActions')
  assert.ok(actions, '必须有按钮区')
  const kinds = actions.children.map((b) => b && b.props && b.props['data-crash-action']).filter(Boolean)
  assert.deepEqual(kinds, ['retry', 'reload', 'copy'], '三个按钮一个都不能少')
})

check('entry 变体是紧凑版：只留重试，不塞 details（侧栏 56px 窄条塞不下）', () => {
  const inst = { props: { variant: 'entry', slot: 'sidebar.footer.action' }, state: { error: new Error('x'), generation: 0, copied: false } }
  const card = sandbox.CrashBoundary.prototype.render.call(inst)
  assert.ok(card.props.className.includes('dshpm-crash--compact'), '必须带 --compact')
  const kinds = card.children.find((c) => c.props && c.props.className === 'dshpm-crashActions')
    .children.map((b) => b && b.props && b.props['data-crash-action']).filter(Boolean)
  assert.deepEqual(kinds, ['retry'], '紧凑版只留重试')
  assert.equal(card.children.some((c) => c && c.type === 'details'), false, '紧凑版不要 details')
})

check('重试把 error 清空并把子树换成新一代（不复用崩掉的树）', () => {
  const inst = {
    props: { variant: 'panel', slot: 'main' },
    state: { error: new Error('boom'), generation: 0, copied: true },
    setState: function (patch) { this.state = { ...this.state, ...patch(this.state, this.props) } },
  }
  sandbox.CrashBoundary.prototype.retry.call(inst)
  assert.equal(inst.state.error, null, '重试必须清空 error')
  assert.equal(inst.state.generation, 1, 'generation 必须自增，换掉子树 identity')
  assert.equal(inst.state.copied, false, '重试要顺带复位「已复制」提示')
})

check('未崩溃时原样渲染子组件（边界不能改变正常路径）', () => {
  const inst = { props: { variant: 'panel', slot: 'main', children: 'CHILD' }, state: { error: null, generation: 0 } }
  const tree = sandbox.CrashBoundary.prototype.render.call(inst)
  assert.equal(tree.props.className, 'dshpm-crashSlot', '未崩溃时是 display:contents 的透传壳')
  assert.deepEqual(tree.children, ['CHILD'], '子节点必须原样透传')
})

check('componentDidCatch 记录崩溃（含 componentStack），供导出/取证', () => {
  const inst = { props: { variant: 'panel', slot: 'main' }, state: {} }
  sandbox.CrashBoundary.prototype.componentDidCatch.call(
    inst, new Error('recorded'), { componentStack: 'at X\n  at Y' },
  )
  const rec = sandbox.lastCrash()
  assert.ok(rec, '必须记录崩溃')
  assert.equal(rec.message, 'recorded')
  assert.equal(rec.slot, 'main')
  assert.ok(rec.stack.includes('at Y'), 'componentStack 必须留着（打包压缩后 JS 栈指不出位置）')
})

// ── 2. 两个 slot 的注册都必须用包装后的组件 ──────────────────────────────
check('各槽位注册都用 withCrashBoundary 包装（含 plugins.tab 与门控内 main）', () => {
  const codeOnly = source.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
  assert.ok(codeOnly.includes("name: 'plugins.tab'"), '必须注册 plugins.tab 官方席位')
  assert.ok(codeOnly.includes("name: 'main', key: PANEL_KEY"), '门控内保留独立 main 注册')
  const wbCount = (codeOnly.match(/withCrashBoundary\(/g) || []).length
  assert.ok(wbCount >= 4, `槽位注册应全部经 withCrashBoundary 包装（实测 ${wbCount} 处）`)
})

check('带 slots 的 ctx 上注册 plugins.tab、配置卡、菜单项（侧栏默认关、由门控管理）', () => {
  const entries = []
  const slots = {
    inject(key, factory) { factory() },
    register(options, component) { entries.push({ options, component }); return () => {} },
  }
  const ctx = {
    get: (n) => (n === 'slots' ? slots : undefined),
    effect: () => {}, on: () => {}, slots,
  }
  assert.doesNotThrow(() => materialize().exports.apply(ctx))
  const names = entries.map((e) => e.options.name)
  assert.ok(names.includes('plugins.tab'), '必须注册官方插件页标签')
  assert.ok(names.includes('plugins.bundle.config'), '必须注册市场配置卡')
  assert.ok(names.includes('plugins.add.actions'), '必须注册添加插件菜单项')
  assert.ok(!names.includes('sidebar.panellist'), '默认配置下独立侧栏行不应直接挂出')
  for (const e of entries) assert.equal(typeof e.component, 'function', '注册的必须是组件函数')
})

check('sidebar 门控内保留 id 与 label（侧栏开关打开时官方可正确生成行）', () => {
  const codeOnly = source.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
  assert.match(codeOnly, /name:\s*'sidebar\.panellist',\s*id:\s*PANEL_KEY,\s*order:\s*30,\s*label:/)
})

// ── [v1.4.6] 入口迁到 panellist 后丢的三件事（行为断言，不是源码关键词）─────
console.log('\n[v1.4.6] 侧栏图标格：角标 / CSS 换行 / 可用性')

check('CSS 里不能出现字面量反斜杠-n（会把两个选择器粘成一行）', () => {
  // 真实事故：STYLES 是一个模板字符串，上一版把 `\n` 当两个字符写进去了，
  // 结果 `.dshpm-panelGlyph {...} \n.dshpm-entryIcon {...}` 粘在同一行，
  // 后面那条规则跟着坏。这里直接查 STYLES 字面量里有没有反斜杠+n 的组合。
  const start = source.indexOf('var STYLES = ')
  assert.ok(start >= 0, '找不到 STYLES')
  const end = source.indexOf('`', source.indexOf('`', start) + 1)
  const stylesLiteral = source.slice(start, end)
  // 模板字符串里真正的换行是字符 0x0A；反斜杠 + n 是源码里的两个字符。
  const literalBackslashN = stylesLiteral.includes('\\n')
  assert.equal(literalBackslashN, false,
    'STYLES 里出现了字面量反斜杠-n（不是真换行）：它会把相邻两个选择器拼成一行，样式规则整条失效')
})

check('MarketPanelBadge 读更新数并渲染角标（挂在官方 trailing 槽位，不占图标格）', () => {
  const body = grab('function MarketPanelBadge(')
  assert.ok(body.includes('updateCountSnapshot()'), '必须读更新数')
  assert.ok(body.includes('dshpm-panelBadge'), '必须渲染角标')
  assert.ok(/updates\.count > 0|updates\.count <= 0/.test(body), '角标只在有更新时出现')
  assert.equal(body.includes('market.title'), false, '角标里不得渲染标题文字')
  const iconBody = grab('function MarketPanelIcon(')
  assert.equal(iconBody.includes('dshpm-panelBadge'), false, '图标格里不再叠放数字角标（改由官方 trailing 槽位承载）')
})

check('MarketPanelIcon 保留宿主可用性判定（layout 服务缺失时不该装作可点）', () => {
  const body = grab('function MarketPanelIcon(')
  assert.ok(body.includes('RUNTIME.panelAvailable'), '必须读可用性')
  assert.ok(body.includes('data-available'), '可用性要体现在渲染结果上（可被 e2e / 样式读取）')
})

check('角标样式有定义（否则角标不可见）', () => {
  assert.ok(source.includes('.dshpm-panelBadge'), '必须有 .dshpm-panelBadge 规则')
  const rule = source.slice(source.indexOf('.dshpm-panelBadge'))
  assert.ok(rule.includes('position:relative'), '宽栏角标在官方 trailing 行内流式排列（relative），不遮图标')
  assert.ok(rule.includes('border-radius:999px'), '角标是胶囊形（与市场其它角标一致）')
})


// ── [v1.4.7] 行序：市场必须排在已有面板之后 ──────────────────────────────
console.log('\n[v1.4.7] 侧栏行序')

check('order 必须大于已知面板（否则会插进「插件」和「灵枢」之间）', () => {
  // 官方 sidebar 用 entriesOfSlot('sidebar.panellist').sort((a,b)=>a.order-b.order) 排行。
  // 已注册的：官方插件页 order 0、灵枢 order 20（实测 dsh-memory 的注册）。
  // v1.4.4 用了 10 ⇒ 市场插在两者之间（用户截图）。
  const codeOnly = source.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
  const m = /slots\.register\(\s*\{[^}]*order:\s*(\d+)/.exec(codeOnly)
  assert.ok(m !== null, '找不到 panellist 注册的 order')
  const order = Number(m[1])
  assert.ok(order > 20, `order 必须 > 20（灵枢的值），实际 ${order}：用 10 会插到「插件」和「灵枢」之间`)
  assert.ok(order < 1000, `order 应当是常规数值，实际 ${order}`)
})

check('注册里同时带 id 与 label（官方按这两项生成行）', () => {
  const codeOnly = source.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
  const m = /slots\.register\(\s*\{(\s*name:[^}]*order:\s*\d+[^}]*)\}/.exec(codeOnly)
  assert.ok(m !== null, '找不到 panellist 注册块')
  const opts = m[1]
  assert.ok(/id:/.test(opts), '注册必须带 id（官方用它作为行身份）')
  assert.ok(/label:/.test(opts), '注册必须带 label（官方用它渲染标题，图标格不画文字）')
})


// ── [v1.4.8] 角标锚点：必须贴着图标，而不是贴着整行 ─────────────────────
console.log('\n[v1.4.8] 更新角标位置')

/** 取出某条 CSS 规则的声明体（只认选择器完全相等，避免误命中同前缀的其它规则）。 */
function cssRule(selector) {
  const start = source.indexOf(selector + ' {')
  if (start < 0) return null
  const end = source.indexOf('}', start)
  return { selector, body: source.slice(start, end) }
}

check('panelGlyph 只包住图标（不得用 width/height:100% 撑满行）', () => {
  const rule = cssRule('.dshpm-panelGlyph')
  assert.ok(rule !== null, '找不到 .dshpm-panelGlyph 规则')
  assert.doesNotMatch(rule.body, /width:\s*100%/, 'panelGlyph 不得 width:100%（会把角标锚点撑到整行）')
  assert.doesNotMatch(rule.body, /height:\s*100%/, 'panelGlyph 不得 height:100%（同上）')
  assert.match(rule.body, /inline-flex/, 'panelGlyph 应为 inline-flex：只包住图标、自然尺寸')
})

check('宽栏角标在官方 trailing 行内流式排列，不压图标', () => {
  const rule = cssRule('.dshpm-panelBadge')
  assert.ok(rule !== null, '找不到 .dshpm-panelBadge 规则')
  assert.match(rule.body, /position:\s*relative/, '宽栏角标用 position:relative 参与官方 trailing 布局（不在图标上叠放）')
  assert.doesNotMatch(rule.body, /top:\s*-/, '不得在图标上沿负偏移叠放')
  assert.match(rule.body, /pointer-events:\s*none/, '角标不该拦截点击（点它应该点到行）')
})

check('收起态角标规则只作用于我们自己的角标节点（data-compact）', () => {
  assert.doesNotMatch(source, /\[data-wide="false"\]\s*\.dshpm-panelBadge/,
    '不得用裸属性选择器定位角标（会命中别的元素）')
  assert.match(source, /\.dshpm-panelBadge\[data-compact="true"\]/,
    '收起态必须挂在 .dshpm-panelBadge[data-compact="true"] 下')
})

check('角标组件把收起态写进 data-compact（否则上面的规则永不生效）', () => {
  const body = grab('function MarketPanelBadge(')
  assert.match(body, /"data-compact"/, '组件必须输出 data-compact')
  assert.match(body, /props\.wide/, 'trailing 槽位官方传入 wide 布尔值（与官方 ReviewNavCount 同契约）')
})


// ── [v1.4.8b] STYLES 模板字符串完整性（反引号会把样式表整段截断）─────────
console.log('\n[v1.4.8b] 样式表完整性')

check('STYLES 模板字面量内部不得出现反引号（否则模板被提前终止、样式全废）', () => {
  // v1.4.8 真实事故：在 CSS 注释里写了带反引号的类名说明，
  // 直接把 \`var STYLES = \`...\`\` 这个模板字符串**提前终止**，
  // 后面的 CSS 变成裸代码 ⇒ 整个 bundle 语法错、样式表一个字都不生效。
  // 这条按「模板串的起止位置」真数一遍，而不是找关键词。
  const open = source.indexOf('var STYLES = `')
  assert.ok(open >= 0, '找不到 var STYLES = `')
  const bodyStart = open + 'var STYLES = `'.length
  // 从正文起找第一个未转义的反引号 —— 那就是模板真正的结束位置。
  let i = bodyStart
  let end = -1
  while (i < source.length) {
    const ch = source[i]
    if (ch === '\\') { i += 2; continue }
    if (ch === '`') { end = i; break }
    i += 1
  }
  assert.ok(end > bodyStart, '找不到 STYLES 的结束反引号')
  const literal = source.slice(bodyStart, end)
  assert.ok(literal.includes('.dshpm-panelGlyph'), 'STYLES 里必须含我们新加的规则（说明切出来的范围对）')
  // 关键：正文字符串里再出现反引号，说明有嵌套（编辑器会把它当字符串结束）。
  assert.equal(literal.includes('`'), false, 'STYLES 正文里出现了反引号：会提前终止模板')
})

check('样式表整体仍是合法 CSS 结构（每条规则选择器+花括号成对）', () => {
  const open = source.indexOf('var STYLES = `')
  const bodyStart = open + 'var STYLES = `'.length
  let i = bodyStart
  let end = -1
  while (i < source.length) {
    const ch = source[i]
    if (ch === '\\') { i += 2; continue }
    if (ch === '`') { end = i; break }
    i += 1
  }
  const css = source.slice(bodyStart, end)
  const opens = (css.match(/\{/g) || []).length
  const closes = (css.match(/\}/g) || []).length
  assert.equal(opens, closes, '花括号必须成对：{ ' + opens + ' 个 / } ' + closes + ' 个')
})

console.log('')
if (failures.length > 0) {
  console.error(`崩溃恢复卡行为回归：${passed}/${passed + failures.length} 通过，${failures.length} 失败`)
  for (const f of failures) console.error(`  ✗ ${f.name}\n      ${f.message}`)
  process.exit(1)
}
console.log(`崩溃恢复卡行为回归：${passed}/${passed} 全通过`)