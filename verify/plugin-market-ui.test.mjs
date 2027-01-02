/**
 * 主市场 UI 独立子组件「插件市场ui界面」（dsh-market-ui）契约回归：
 * 1. cordis.patch.yml 有两行：宿主后端（deepseek-harness-market）与 UI 子组件（dsh-market-ui 裸包名），行 id 互不重复且不等于各自包名；
 * 2. 子组件 package.json 声明 dsh.client、./client、./locale/*.json，且 locale 中文标题为「插件市场ui界面」；
 * 3. 主包通过精确版本 dependencies + bundleDependencies 内嵌子组件包（prepack 暂存），files 不重复收录 ui-market 源码目录（避免与 bundleDependencies 内嵌副本重复分发），主包自身仍声明设置入口 client；
 * 4. 子组件 client.js 注册 id 为 dsh-market-ui，注册「插件市场」标签、侧边栏入口与市场偏好设置，走主包 /plugin-market 接口而非自建目录之外的新路由。
 *
 * 用法：node verify/plugin-market-ui.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import vm from 'node:vm'

const pkgDir = 'plugin-market'
const subDir = 'plugin-market/ui-market'
const patch = readFileSync(`${pkgDir}/cordis.patch.yml`, 'utf8')
const rootPkg = JSON.parse(readFileSync(`${pkgDir}/package.json`, 'utf8'))
const subPkg = JSON.parse(readFileSync(`${subDir}/package.json`, 'utf8'))
const source = readFileSync(`${subDir}/lib/client.js`, 'utf8')

const rows = [...patch.matchAll(/-\s+id:\s*(\S+)\s*\n\s*name:\s*['"]?([^'"\s]+)['"]?/g)].map((m) => ({ id: m[1], name: m[2] }))
assert.equal(rows.length, 2, 'patch 恰好 insert 两行（后端 + UI）')
assert.deepEqual(rows.map((r) => r.name), ['deepseek-harness-market', 'dsh-market-ui'], '两行 name 分别为后端包名与 UI 子包裸包名')
for (const r of rows) assert.notEqual(r.id, r.name, `行 id ${r.id} 不应与 name 相同，避免详情页重复显示`)
assert.equal(new Set(rows.map((r) => r.id)).size, 2, '两个行 id 互不相同')
assert.ok(!existsSync(`${pkgDir}/ui-index-discovery`), '旧的多余索引市场子目录已移除')

assert.equal(subPkg.name, 'dsh-market-ui')
assert.equal(subPkg.dsh.client.platform, 'web')
assert.equal(subPkg.exports['./client'], './lib/client.js')
assert.equal(subPkg.exports['./locale/*.json'], './locale/*.json')
assert.equal(subPkg.exports['./package.json'], './package.json')
assert.ok(subPkg.main && subPkg.exports['.'])
assert.equal(rootPkg.dependencies['dsh-market-ui'], rootPkg.version)
assert.ok(Array.isArray(rootPkg.bundleDependencies) && rootPkg.bundleDependencies.includes('dsh-market-ui'))
assert.equal(typeof rootPkg.scripts?.prepack, 'string')
assert.ok(existsSync('plugin-market/scripts/prepare-bundled-ui.mjs'), 'prepack 暂存脚本存在')
assert.ok(!rootPkg.files.includes('ui-market'), 'files 不重复收录 ui-market：内嵌副本由 bundleDependencies 随 node_modules/dsh-market-ui 分发，源码目录继续保留在仓库与 prepack 暂存来源')
assert.equal(rootPkg.dsh.client.platform, 'web', '主包只声明设置面板用的客户端模块')
assert.equal(rootPkg.exports['./client'], './lib/client-settings.js')

const zh = JSON.parse(readFileSync(`${subDir}/locale/zh.json`, 'utf8')).meta
const en = JSON.parse(readFileSync(`${subDir}/locale/en.json`, 'utf8')).meta
assert.equal(zh.title, '插件市场ui界面', '中文组件名正是「插件市场ui界面」')
assert.ok(zh.description && zh.description.length > 0)
assert.equal(en.title, 'Plugin Market UI')

// 加载真实 client bundle 验证插槽与接口归属
const registrations = []
const slotInjects = []
const slots = {
  inject(name, fn) { slotInjects.push(name); const d = fn(); return typeof d === 'function' ? d : () => {} },
  register(opts, comp) { registrations.push({ opts, comp }); return () => {} }
}
const sandbox = {
  window: { __ModuleLoader__: { load(def) { sandbox.def = def } } },
  document: { getElementById() { return { tagName: 'STYLE' } }, createElement() { return {} }, head: { appendChild() {} }, querySelectorAll() { return [] } },
  navigator: { language: 'zh-CN' },
  fetch: () => new Promise(() => {}),
  setTimeout, clearTimeout, setInterval, clearInterval, Promise, console
}
vm.createContext(sandbox)
new vm.Script(source).runInContext(sandbox)
assert.equal(sandbox.def.id, 'dsh-market-ui', '模块注册 id 等于子包名')
const mod = sandbox.def.factory((id) => {
  if (id === 'react') return { createElement: (tag, props, ...children) => ({ tag, props: props || {}, children }), Fragment: 'Fragment', useState: (x) => [x, () => {}], useEffect: () => {}, useRef: (x) => ({ current: x }), useMemo: (fn) => fn() }
  if (id === '@deepseek-ai/dsh-client-ui-primitives') return { Tooltip: (p) => p.children }
  throw new Error('unexpected require ' + id)
})
assert.deepEqual(Array.from(mod.inject), ['slots', 'layout', 'locale'])
const ctx = {
  get(name) { return name === 'slots' ? slots : name === 'layout' ? { selectPanel() {} } : name === 'locale' ? { getLocale: () => ({ active: 'zh' }), subscribe: () => () => {} } : undefined },
  effect(fn) { fn() },
  on() {}
}
mod.apply(ctx)
const names = registrations.map((r) => r.opts.name)
assert.ok(names.includes('plugins.tab'), '注册了官方插件页的「插件市场」标签')
const tab = registrations.find((r) => r.opts.name === 'plugins.tab')
assert.equal(tab.opts.label(), '插件市场', '标签名仍是「插件市场」')
assert.ok(source.includes("slots.inject('main'") && source.includes("slots.inject('sidebar.panellist'") && source.includes('createSlotGate'), '保留了独立主面板与侧边栏入口门控')
assert.ok(!names.includes('plugins.bundle.config') && !names.includes('plugins.row.config'), 'UI 模块不注册设置槽位（设置归属主包设置模块）')
assert.ok(source.includes('window.addEventListener(PREFS_EVENT'), 'UI 模块订阅主包设置广播事件实时切换入口')
assert.ok(source.includes("var API_PREFIX = '/plugin-market'") || source.includes('var API_PREFIX = "/plugin-market"'), '仍调用主包后端 /plugin-market 接口')
console.log('插件市场ui界面独立子组件契约回归：全部通过')
