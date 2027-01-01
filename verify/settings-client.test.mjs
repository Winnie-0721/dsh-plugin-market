/**
 * 主组件设置模块（lib/client-settings.js）归属与独立性回归：
 * 关掉「插件市场ui界面」（dsh-market-ui）组件后，主组件行的设置仍然由主包自己的客户端模块提供。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync('plugin-market/lib/client-settings.js', 'utf8')
const pkg = JSON.parse(readFileSync('plugin-market/package.json', 'utf8'))
assert.equal(pkg.exports['./client'], './lib/client-settings.js')

let handoff = null
const sandbox = { window: { __ModuleLoader__: { load(d) { handoff = d } }, dispatchEvent() {}, addEventListener() {}, removeEventListener() {} }, navigator: { language: 'zh-CN' }, CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail }, setTimeout, clearTimeout, Promise, console }
vm.createContext(sandbox)
new vm.Script(source).runInContext(sandbox)
assert.equal(handoff.id, 'deepseek-harness-market', '设置模块随后端包加载（id = 主包名），与 dsh-market-ui 解耦')
const mod = handoff.factory((id) => { if (id === 'react') return { createElement: (tag, props, ...children) => ({ tag, props: props || {}, children }), useState: (x) => [x, () => {}], useEffect: (fn) => { const c = fn(); return c } } })
assert.deepEqual(Array.from(mod.inject), ['slots'])
const regs = []
const ctx = { get(n) { return n === 'slots' ? { inject(k, f) { f(); return () => {} }, register(o, c) { regs.push({ o, c }); return () => {} } } : undefined }, effect(fn) { fn() } }
mod.apply(ctx)
const keys = regs.map(r => r.o.name + ':' + r.o.key)
assert.ok(keys.includes('plugins.bundle.config:deepseek-harness-market'))
assert.ok(keys.includes('plugins.row.config:deepseek-harness-market#plugin-market-backend'), '设置只挂主组件行 plugin-market-backend')
assert.ok(!keys.some(k => k.includes('#plugin-market-ui')), 'UI 组件行下不挂设置')
assert.ok(regs.every(r => !r.o.name.includes('plugins.tab') && !r.o.name.includes('sidebar')), '设置模块不注册标签页或侧边栏')
console.log('主组件设置模块归属与独立开关回归：全部通过')
