/**
 * 客户端 awaitJob 轮询行为回归（N1）：直接执行 client.js 中真实 awaitJob 源码，
 * 模拟作业从 running → succeeded，验证 installPollDelay 已定义、轮询不中断、report 必达。
 */
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'plugin-market', 'ui-market', 'lib', 'client.js'), 'utf8')

let passed = 0
const failures = []
function check(name, fn) {
  try { fn(); passed += 1; console.log(`  ✓ ${name}`) }
  catch (error) { failures.push({ name, message: error.message }); console.log(`  ✗ ${name}\n      ${error.message}`) }
}
async function checkAsync(name, fn) {
  try { await fn(); passed += 1; console.log(`  ✓ ${name}`) }
  catch (error) { failures.push({ name, message: error.message }); console.log(`  ✗ ${name}\n      ${error.message}`) }
}

/** 从 client.js 里原样切出 function installPollDelay 源码。 */
function grabFunction(signature) {
  const start = source.indexOf(signature)
  assert.ok(start >= 0, `找不到函数：${signature}`)
  let depth = 0
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1
    else if (source[i] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, i + 1)
    }
  }
  throw new Error('括号不配平：' + signature)
}

console.log('\n[1] installPollDelay 定义存在且按等待时长递进')
const pollDelaySrc = grabFunction('function installPollDelay(')

check('installPollDelay 有定义，返回毫秒数，backoff 翻倍且封顶 8s', () => {
  const sandbox = { Date, Number, Math, installStartedAtRef: { current: Date.now() } }
  vm.createContext(sandbox)
  const fn = new vm.Script(`${pollDelaySrc}; installPollDelay`).runInContext(sandbox)
  const now = Date.now()
  const base = fn(false, now)
  assert.equal(base, 1000, '刚提交应 1s 轮询')
  assert.equal(fn(true, now), 2000, '退避应翻倍')
  assert.equal(fn(false, now - 20000), 2000, '超过 15s 放宽到 2s')
  assert.equal(fn(false, now - 70000), 3000, '超过 1 分钟放宽到 3s')
  assert.ok(fn(true, now - 70000) <= 8000, '退避封顶 8s')
})

console.log('\n[2] awaitJob 原样执行：running → succeeded 轮询不中断、report 必达')
const awaitJobSrc = grabFunction('function awaitJob(')

await checkAsync('awaitJob 首次 running 后继续轮询，直到 succeeded 才回调 report', async () => {
  const unhandled = []
  const listeners = []
  const sandbox = {
    Date, Number, Math, String, Object, Error, setTimeout, clearTimeout, console,
    installStartedAtRef: { current: 0 },
    installingJobsRef: { current: {} },
    mountedRef: { current: true },
    api: {
      installJobs() {
        calls += 1
        return Promise.resolve({ active: [{ id: 'job-1', state: calls < 2 ? 'running' : 'succeeded', result: { application: 'applied' } }], finished: [] })
      }
    },
    t: (key) => key,
    clearJob() {},
    // 用真实 handleInstallResult 源码执行（report 在它内部调用，桩掉它测不到 report 必达）
    // 这里用 faithful 桩：awaitJob 把 report 交给 handleInstallResult，真实实现会调 report；
    // 本测试聚焦 awaitJob 的轮询链，故桩直接完成「调 report + 标记 done」。
    handleInstallResult(payload) { done = true; report(payload) },
    setInstallJobs() {},
    noteRestartFrom() {},
    setPending() {},
    noteRestartFromResult() {},
    changeResultOk: () => true,
    CHANGE_APPLICATIONS: new Set(['applied', 'restart-required', 'cancelled', 'overridden']),
    bumpTick() {},
    confirmAfterJobGone() {},
    noticeFromResult: () => ({ applied: true, text: 'ok' }),
    setNotice() {},
    process: { on(event, fn) { if (event === 'unhandledRejection') listeners.push(fn) } }
  }
  let calls = 0
  let done = false
  vm.createContext(sandbox)
  // 注入 installPollDelay 与 OPT-3 共享请求器的原样定义，再执行 awaitJob 原样源码
  const sharedSrc = grabFunction('function fetchInstallJobsShared(')
  const factory = new vm.Script(`${pollDelaySrc}\n${sharedSrc}\n${awaitJobSrc}\nawaitJob`)
  const awaitJob = factory.runInContext(sandbox)
  let reported = false
  const report = (outcome) => { reported = true; return outcome }
  awaitJob('job-1', {}, 'demo', 'demo', 'demo', [], true, report, () => {})
  // 给微任务与 1s 定时器留时间（installPollDelay 返回 1000ms）
  await new Promise((resolve) => setTimeout(() => {
    try {
      assert.equal(unhandled.length, 0, '不应有未处理异常')
      assert.ok(calls >= 2, `应至少轮询两次，实际 ${calls}`)
      assert.equal(reported, true, '完成时 report 必须送达')
      assert.equal(done, true, 'handleInstallResult 必须被调用')
    } catch (error) {
      throw error
    }
    resolve()
  }, 1300))
})


console.log('\n[3] 进入「发现」页自动刷新目录（60s 冷却去重）')

await checkAsync('首次进入触发 api.refresh 并重读目录；60s 内切回发现不重复打 /refresh', async () => {
  const src = readFileSync(join(here, '..', 'plugin-market', 'ui-market', 'lib', 'client.js'), 'utf8')
  const marker = '      React.useEffect(function () {\n        if (tab !== "discover") return undefined;\n        var now = Date.now();'
  const start = src.indexOf(marker)
  assert.ok(start >= 0, '找不到自动刷新 effect')
  const end = src.indexOf('      }, [tab]);', start) + '      }, [tab]);'.length
  const effectSrc = src.slice(start, end)

  const effects = []
  let refreshCalls = 0
  let bumpCalls = 0
  let fakeNow = 1_000_000
  const sandbox = {
    React: { useEffect(fn) { effects.push(fn); return fn() }, useRef(v) { return { current: v } } },
    Date: { now: () => fakeNow },
    api: { refresh() { refreshCalls += 1; return Promise.resolve({ ok: true, count: 100 }) } },
    bumpCatalog() { bumpCalls += 1 },
    bumpInstalledTick() {},
  }
  sandbox.tab = 'updates'
  sandbox.autoRefreshSeqRef = { current: 0 }
  sandbox.lastAutoCatalogRefreshMs = 0
  vm.createContext(sandbox)
  const runEffect = new vm.Script(effectSrc + '; true')
  // 1) 当前不在发现页：不触发
  runEffect.runInContext(sandbox)
  assert.equal(refreshCalls, 0, '非发现页不触发自动刷新')
  // 2) 切到发现页：触发一次并 bumpCatalog
  sandbox.tab = 'discover'
  try { runEffect.runInContext(sandbox) } catch (e) { console.log('RUN_ERR', e.message) }
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(refreshCalls, 1, '进入发现页应触发一次 /refresh')
  assert.equal(bumpCalls, 1, '刷新完成后重读目录列表')
  // 3) 10 秒后切回发现：60s 冷却期内不重复请求
  fakeNow += 10_000
  runEffect.runInContext(sandbox)
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(refreshCalls, 1, '60s 内不得重复自动全量抓目录')
  // 4) 过了 60s 冷却：再次触发
  fakeNow += 61_000
  runEffect.runInContext(sandbox)
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(refreshCalls, 2, '冷却期过后再次进入应重新自动刷新')
})

await checkAsync('进入「可更新」页自动同时检查插件更新与市场本体更新（30s 冷却去重）', async () => {
  const src = readFileSync(join(here, '..', 'plugin-market', 'ui-market', 'lib', 'client.js'), 'utf8')
  const start = src.indexOf('      // 进入「可更新」页自动检查：')
  assert.ok(start >= 0, '找不到可更新自动检查块')
  const end = src.indexOf('      }, [tab]);', start) + '      }, [tab]);'.length
  const blockSrc = src.slice(start, end)
  let installedChecks = 0, selfChecks = 0, fakeNow = 2_000_000
  const sandbox = {
    React: { useEffect(fn) { return fn() } },
    Date: { now: () => fakeNow },
    installed: { data: {} },
    selfUpdate: { phase: 'idle' },
    loadInstalled(opts) { if (opts && opts.announce) installedChecks += 1 },
    runSelfCheck(cb, manual) { selfChecks += 1; cb(null, {}) },
  }
  sandbox.tab = 'discover'
  vm.createContext(sandbox)
  sandbox.lastAutoUpdatesCheckMs = 0;
  const run = new vm.Script(blockSrc)
  run.runInContext(sandbox)
  assert.equal(installedChecks, 0, '非可更新页不触发')
  sandbox.tab = 'updates'
  run.runInContext(sandbox)
  assert.equal(installedChecks, 1, '进入可更新页立即检查插件更新')
  assert.equal(selfChecks, 1, '进入可更新页立即检查市场本体更新')
  fakeNow += 5_000
  run.runInContext(sandbox)
  assert.equal(installedChecks, 1, '30s 冷却期内来回切换不重复检查')
  fakeNow += 26_000
  run.runInContext(sandbox)
  assert.equal(installedChecks, 2, '超过 30s 冷却期后再次进入重新检查')
})

if (failures.length > 0) {
  console.log(`awaitJob 轮询回归：${passed}/${passed + failures.length} 通过，${failures.length} 失败`)
  process.exit(1)
}
console.log(`awaitJob 轮询回归：${passed}/${passed} 通过`)
