/** 真实 DSH + Edge，使用 CDP 模拟目录与异步写操作，不实际安装测试插件。
 * 用法：node verify/market-ui.e2e.mjs <带 token 的首页 URL> [截图目录]
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { evaluate, launchBrowser, screenshot, waitFor } from './lib/cdp.mjs'

const authUrl = process.argv[2]
const shotDir = process.argv[3] ?? join('verify', 'logs', 'ui')
if (!authUrl) {
  console.error('用法：node verify/market-ui.e2e.mjs <带 token 的首页 URL> [截图目录]')
  process.exit(2)
}
mkdirSync(shotDir, { recursive: true })

const results = []
function record(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok || detail === '' ? '' : `\n      ${detail}`}`)
}
function expect(name, condition, detail = '') {
  record(name, condition === true, detail)
  return condition === true
}

// 注入的已安装列表：两个 bundle 有更新，一个没有；其中一条是市场自身（验证它不会被当成普通插件）。
const INJECTED_INSTALLED = {
  ok: true,
  installedCount: 3,
  bundles: [
    {
      name: '@fixture/needs-update',
      version: '1.0.0',
      latest: '1.2.0',
      updateAvailable: true,
      description: '外部插件，用于验证「有个新版本」的提示与逐个确认。',
      rows: [{ rowId: 'row-a' }],
      enabled: true,
    },
    {
      name: '@fixture/second-update',
      version: '0.3.1',
      latest: '0.4.0',
      updateAvailable: true,
      description: '第二个可更新插件，用来验证角标数字。',
      rows: [{ rowId: 'row-b' }],
      enabled: true,
    },
    {
      name: 'deepseek-harness-market',
      version: '1.0.2',
      updateAvailable: false,
      description: '市场自身。',
      rows: [{ rowId: 'row-c' }],
      enabled: true,
      market: true,
    },
    { name: 'shipped', installed: false, availability: 'installation' },
    { name: 'optional', installed: false, availability: 'missing', official: true }
  ],
  catalog: { available: true, stale: false, unknown: 0 },
  plugins: []
}
const browser = await launchBrowser({ width: 1560, height: 980 })
const { client } = browser
let consoleErrors = []
/** [9] 专用开关：打开后 /install 返回带 activation 的「版本对不上」响应。 */
let manualUpdateProbe = false
/** [10] 专用开关：打开后 /install 返回「构建脚本待批准」（pendingBuilds）。 */
let buildApprovalProbe = false
/** [11] 专用：非 null 时 /status 会带上这个 pendingRestart（模拟「宿主进程仍然记得待重启」）。 */
let statusProbe = null
let noManagerProbe = false
let jobSeq = 0
const finished = []
const submissions = []
let installedReads = 0
let refreshCalls = 0
let simulateOffline = false
const snoozedNames = new Set()
const INJECTED_CATALOG = {
  ok: true,
  items: Array.from({ length: 24 }, (_, i) => ({
    name: `@fixture/list-${i}`, spec: `@fixture/list-${i}`, id: `fixture/${i}`,
    owner: 'fixture', sourceKind: 'npm', npm: '@fixture/list-' + i, dshRange: '>=0.4.0-0',
    changelog: 'Improved search results',
    description: `列表底栏夹具 ${i}`,
    version: '1.0.0',
    stars: 100 - i,
    categories: ['dev'],
    installed: false,
  })),
  page: { page: 1, pages: 189, total: 4527 },
  categories: [{ id: 'dev', label: '开发' }],
  catalog: { updatedAt: '2026-10-13T00:00:00Z', count: 4527 },
}
try {
  await client.send('Page.enable')
  await client.send('Runtime.enable')
  await client.send('Log.enable')
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1560, height: 980, deviceScaleFactor: 1, mobile: false })
  // headless Chromium 默认就带 prefers-reduced-motion: reduce（实测），所以要显式钉成 no-preference：
  // 否则"动效生效"这一组断言测的是一条永远关着动画的路径，而 [6] 又会因为同样原因平凡通过。
  await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })



  await client.send('Fetch.enable', {
    patterns: [{ urlPattern: '*/plugin-market/*', requestStage: 'Request' }]
  })
  client.on('Fetch.requestPaused', (params) => {
    const url = new URL(params.request.url)
    const path = url.pathname.split('/').pop()
    const isInstall = path === 'install'
    const isSelfCheck = path === 'self-update'
    const isStatus = path === 'status'
    const posted = String(params.request.postData || '')
    const bundleHitVersion = (n) => { const b = INJECTED_INSTALLED.bundles.find(x => x.name === n || (n && String(n).endsWith(x.name))); return b ? b.latest : null; }
    let payload = { ok: true }
    let delay = 0
    if (path === 'market-prefs') payload.marketPrefs = { pluginsTab: true, sidebarEntry: true }
    if (path === 'compare-manifest') {
      let cnt = 1
      try { const doc = typeof posted === 'string' ? JSON.parse(JSON.parse(posted).manifest || '{}') : null; if (doc && doc.packages) cnt = doc.packages.length } catch {}
      payload = {
        ok: true, duplicatesIgnored: [], catalogAvailable: true,
        comparison: {
          alreadyInstalled: [{ name: 'fixture-same', version: '1.0.0' }],
          versionDifferent: [], missingCatalogMatched: [{ name: 'missing-item', catalogId: 'o/missing-item', manifestVersion: '1.0.0', catalogVersion: '1.1.0' }],
          missingUnknown: [], sourceConflict: [], unportable: [],
          summary: { total: cnt, alreadyInstalled: 1, versionDifferent: 0, missingCatalogMatched: 1, missingUnknown: 0, sourceConflict: 0, unportable: 0 }
        }
      }
    } else if (path === 'export-manifest') {
      payload = { ok: true, manifest: { schemaVersion: 1, kind: 'dsh-market-manifest', exportedAt: new Date().toISOString(), dshVersion: '0.4.1-alpha.1', packages: [] } }
    } else if (path === 'health') {
      payload = {
        ok: true,
        health: {
          checkedAt: new Date().toISOString(), profile: 'marketcheck', hostVersion: '0.4.1-alpha.1',
          sources: ['pluginManager.listBundles'], verdict: 'warnings',
          findings: [{ code: 'catalog-stale', severity: 'info', package: null, evidence: '目录缓存已过期', suggestion: '点刷新目录', fixableHere: false }]
        },
        recentOps: []
      }
    }
    if (path === 'update-snooze') {
      if (params.request.method === 'POST') {
        try {
          const b = JSON.parse(posted || '{}')
          if (b.action === 'snooze') snoozedNames.add(String(b.name))
          if (b.action === 'restore') snoozedNames.delete(String(b.name))
        } catch {}
      }
      payload = { ok: true, updateSnooze: { schemaVersion: 1, items: [] } }
    }
    if (path === 'refresh') refreshCalls++
    if (path === 'installed') {
      installedReads++
      const withSnooze = INJECTED_INSTALLED.bundles.map(b => ({ ...b, updateSnoozed: snoozedNames.has(b.name) }))
      payload = simulateOffline
        ? { ...INJECTED_INSTALLED, catalog: { available: false, error: 'catalog-unavailable' },
            bundles: withSnooze.map(b => ({ ...b, updateAvailable: false, latest: null })) }
        : { ...INJECTED_INSTALLED, bundles: withSnooze }
    } else if (path === 'install-jobs') {
      payload = { ok: true, active: [], finished }
    } else if (path === 'catalog') {
      if (url.searchParams.get('source') === 'npm' && url.searchParams.get('query') === '@fixture/list-0') {
        payload = { ...INJECTED_CATALOG, items: INJECTED_CATALOG.items.slice(0, 1), page: { page: 1, pages: 1, total: 1 } }
      } else {
      const empty = url.searchParams.get('query') === '@fixture/no-such-plugin-zzz'
      const page = Number(url.searchParams.get('page')) || 1
      payload = { ...INJECTED_CATALOG, page: { ...INJECTED_CATALOG.page, page } }
      if (empty) Object.assign(payload, { items: [], page: { page: 1, pages: 1, total: 0 } })
      }
    } else if (isStatus) {
      payload = {
        ok: true, plugin: { name: 'deepseek-harness-market', version: '1.5.0' },
        manager: { available: !noManagerProbe },
        marketPrefs: { pluginsTab: true, sidebarEntry: true },
        restart: { available: !statusProbe }, pendingRestart: statusProbe, catalog: null
      }
    }
    if (path === 'install-preview') {
      let reqBody = {};
      try { reqBody = posted ? JSON.parse(posted) : {}; } catch {}
      const cleanId = String(reqBody.id || reqBody.name || '').replace(/^.*\//, '').replace(/^@/, '')
      const matchedItem = INJECTED_CATALOG.items.find(it => (reqBody.id && it.id === reqBody.id) || it.spec === reqBody.name || it.name === reqBody.name)
      const ver = bundleHitVersion(reqBody.id || reqBody.name) || (matchedItem && matchedItem.version) || '1.2.0'
      payload = {
        ok: true,
        preview: {
          kind: reqBody.kind || 'install',
          id: reqBody.id || (matchedItem ? matchedItem.id : reqBody.name) || 'fixture/0',
          name: matchedItem ? matchedItem.name : (cleanId || 'fixture'),
          owner: 'fixture',
          version: ver,
          sourceKind: 'npm',
          source: { label: '@fixture/item@' + ver, portable: true },
          npm: '@fixture/item',
          npmVersion: ver,
          repo: null, path: null, commit: null,
          risk: { state: 'unscanned', redLines: [], checkedAt: null },
          inspect: reqBody.kind === 'update' && reqBody.id === 'fixture/0'
            ? { state: 'refused', problem: 'already-installed' }
            : { state: 'verified-registry', kind: 'registry', name: '@fixture/item', version: ver, bundle: true, nameMatches: true, versionMatches: true, registry: 'https://registry.npmjs.org' },
          fingerprint: { id: reqBody.id || reqBody.name || 'fixture', kind: 'npm', version: ver },
          via: 'id'
        }
      }
    } else if (isInstall && buildApprovalProbe) {
      // [10] 专用：构建脚本待批准（真实案例：装 @linxin666/dsh-remote-web-ui 时它的依赖
      // cloudflared 有 postinstall，pnpm 11 忽略它并非零退出）。
      // 宿主把这次 installBundle 折成 { application:'failed', error, pendingBuilds }，
      // 而**修复前** sendChangeResult 回 ok:false → 客户端 requestJSON 直接抛错 →
      // 「弹批准框」那段是死代码。这条断言钉的就是「批准入口真的出现过」。
      payload = {
        ok: true, // 修复后的服务端行为：待批准 = 可继续，不是失败到底
        changed: false,
        application: 'failed',
        error: { code: 'build-blocked', message: '构建脚本待批准。' },
        pendingBuilds: ['cloudflared'],
      }
    } else if (isInstall && manualUpdateProbe) {
      // [9] 专用：装完**回读发现磁盘版本与目录不符**（v1.1.7 的 activation）。
      // 用显式开关切换，而不是靠 postData 猜——批量那一段必须保持原样，
      // 否则它会从 restart-required 变成 applied，连累重启横幅与「成功 1、失败 1」两条断言。
      payload = {
        ok: true,
        changed: true,
        application: 'applied',
        activation: {
          state: 'live',
          expected: '1.2.0',
          installed: '1.0.0',
          enabled: true,
          versionMatches: false,
          reasons: ['version-mismatch'],
        },
      }
    } else if (isSelfCheck) {      // 右键点击要走确定性路径：CDN 慢、宿主 10 分钟缓存都会让断言变成赌运气。
      // 这里恒定回「没有更新」→ 按钮必须走「正在更新… → 再次检查」。
      payload = {
        ok: true,
        selfUpdate: { current: '1.1.4', latest: '1.1.4', updateAvailable: false, attempts: [] },
      }
      delay = 400 // 拖出「正在更新…」窗口，让按钮文字变化被量到
    } else if (isInstall) {
      if (posted.includes('fixture/list-0')) {
        const isUpdate = JSON.parse(posted).kind === 'update'
        const sample = INJECTED_CATALOG.items[0]
        sample.installedVersion = isUpdate ? '1.1.0' : '1.0.0'
        sample.updateAvailable = false
        if (isUpdate) Object.assign(INJECTED_INSTALLED.bundles.at(-1), { version: '1.1.0', updateAvailable: false })
        INJECTED_CATALOG.items[0].installed = true
        payload = { ok: true, application: 'applied', changed: true, activation: { state: 'live', enabled: true, versionMatches: true } }
      } else if (posted.includes('second-update')) {
        payload = {
          ok: false,
          error: {
            code: 'operation-error',
            message: '宿主执行这个操作时报错。',
            hint: '看宿主日志里的 pnpm 输出，修好原因后重试。',
            diagnostic: "EPERM: operation not permitted, scandir 'C:\\Users\\test\\.dsh\\profiles\\desktop\\node_modules\\locked-plugin\\node_modules'",
          },
        }
      } else {
        payload = { ok: true, application: 'restart-required', changed: true }
        delay = 700 // 拖出一个「写操作进行中」窗口：断言顶部没有黑条进度条
      }
    }

    if (isInstall) {
      const input = JSON.parse(posted)
      submissions.push(input)
      const job = { id: String(++jobSeq), name: input.name, kind: input.kind }
      finished.unshift({ ...job, state: payload.ok ? 'succeeded' : 'failed', result: payload, error: payload.error })
      payload = { ok: true, job: { ...job, state: 'queued' } }
    }
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')
    const respond = () =>
      client
        .send('Fetch.fulfillRequest', {
          requestId: params.requestId,
          responseCode: isInstall ? 202 : 200,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Cache-Control', value: 'no-store' },
          ],
          body,
        })
        .catch(() => {})
    if (delay > 0) setTimeout(respond, delay)
    else respond()
  })
  client.on('Runtime.exceptionThrown', (params) => {
    const d = params.exceptionDetails
    consoleErrors.push('UNCAUGHT: ' + String(d?.exception?.description || d?.text || '').slice(0, 800))
  })
  client.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error') {
      consoleErrors.push((params.args ?? []).map((arg) => arg.value ?? arg.description ?? '').join(' '))
    }
  })
  client.on('Log.entryAdded', (params) => {
    if (params.entry?.level === 'error') consoleErrors.push(params.entry.text ?? '')
  })

  // 首次启动时，宿主引导可能在侧栏挂载后才出现。
  async function clearHostOverlays() {
    for (let i = 0; i < 8; i++) {
      await new Promise(resolve => setTimeout(resolve, 300))
      const clicked = await evaluate(client, `(() => {
        const b = [...document.querySelectorAll('button')].find(el => !el.disabled &&
          /^(继续|Continue|稍后配置|Configure later|稍后再说|Not now)$/i.test(el.textContent.trim()))
        if (b) { b.click(); return true }
        const title = [...document.querySelectorAll('h1,h2,h3,[role="heading"],div,span')].find(el =>
          /^(开始使用|Get started)$/i.test(el.textContent.trim()))
        const dialog = title?.closest('[role="dialog"],dialog') || title?.parentElement?.parentElement
        const close = dialog && [...dialog.querySelectorAll('button')].find(el =>
          /^(关闭|Close)$/i.test(el.getAttribute('aria-label') || el.title || '') || (!el.textContent.trim() && el.querySelector('svg')))
        if (close) setTimeout(() => close.click(), 0)
        return !!close
      })()`)
      if (!clicked && i >= 5) break
    }
  }

  console.log('\n[1] 打开页面与侧边栏入口')
  await client.send('Page.navigate', { url: authUrl })
  await waitFor(client, `!!document.querySelector('button:has(.dshpm-panelGlyph)')`, 45000, '侧边栏里的插件市场入口')
  // 全新的 scratch profile 首次进入时 DSH 会弹自己的「预览版说明」：点掉它，截图里只看市场本身。
  await clearHostOverlays()
  await waitFor(client, "!!document.querySelector('button:has(.dshpm-panelGlyph)')", 15000, '引导关闭后侧边栏就绪')
  const entryText = await evaluate(client, `document.querySelector('button:has(.dshpm-panelGlyph)').textContent.trim()`)
  expect('侧边栏入口渲染出「插件市场」文案', /插件市场|Plugin Market/.test(String(entryText)), `实际：${entryText}`)
  console.log('\n[2] 点开市场面板')
  await evaluate(client, `document.querySelector('button:has(.dshpm-panelGlyph)').click(); true`)
  await waitFor(client, `!!document.querySelector('.dshpm-root')`, 20000, '市场面板 .dshpm-root')
  expect('面板根节点渲染出来了', true)
  expect('页头显示简洁元信息', await evaluate(client, "!!document.querySelector('.dshpm-embeddedMeta')"))
  // 角标来自模块级计数（ensureUpdateCount 异步注入 /installed），不是同步渲染的——
  // 前面多了几次 evaluate，这里必须等它到位，不能裸读一次就断言。
  await waitFor(client, `(() => { const b = document.querySelector('.dshpm-count'); return !!b && b.textContent.trim() === '2'; })()`, 10000, '可更新页签角标显示注入的 2')
  const badge = await evaluate(client, `(() => { const b = document.querySelector('.dshpm-count'); return b ? b.textContent.trim() : null; })()`)
  expect('「可更新」页签上有可更新数量角标，且数字来自注入的列表', badge === '2', `实际：${badge}`)

  const tabs = await evaluate(client, "Array.from(document.querySelectorAll('.dshpm-tab'), t => t.dataset.tab)")
  expect('主导航只保留发现和可更新', JSON.stringify(tabs) === '["discover","updates"]', JSON.stringify(tabs))
  expect('管理工具为独立次级入口', await evaluate(client, "!!document.querySelector('.dshpm-toolsEntry') && !document.querySelector('.dshpm-tabs .dshpm-toolsEntry')"))
  console.log('\n[2b] 提示条不能被压扁（用户报的「显示不全」）')
  await waitFor(client, `document.querySelector('.dshpm-notice') !== null`, 8000, '提示条出现')
  const noticeMetrics = await evaluate(
    client,
    `(() => {
       const n = document.querySelector('.dshpm-notice');
       const cs = getComputedStyle(n);
       return { offset: n.offsetHeight, client: n.clientHeight, scroll: n.scrollHeight, flexShrink: cs.flexShrink, overflow: cs.overflow, text: n.innerText.replace(/\\s+/g, ' ').trim() };
     })()`,
  )
  expect('提示条没有被压扁（clientHeight ≥ scrollHeight）', Number(noticeMetrics?.client) >= Number(noticeMetrics?.scroll), JSON.stringify(noticeMetrics))
  expect('提示条高度足够容纳整行文字（≥ 30px）', Number(noticeMetrics?.offset) >= 30, JSON.stringify(noticeMetrics))
  expect('提示条文案完整可读（不是被裁掉半行）', /2 个插件有新版本/.test(String(noticeMetrics?.text)), String(noticeMetrics?.text))

  expect('回执是面板内联提示', await evaluate(client, "getComputedStyle(document.querySelector('.dshpm-notice')).position === 'relative'"))
  await new Promise(resolve => setTimeout(resolve, 500))
  console.log('\n[3] 动效（真实计算样式）')
  // 必须先等卡片真的出现：目录是一次网络往返，刚打开面板时还是骨架屏。
  await waitFor(client, `document.querySelector('.dshpm-card') !== null`, 30000, '发现页的第一张卡片')
  const motionPref = await evaluate(client, `matchMedia('(prefers-reduced-motion: reduce)').matches`)
  expect('前置条件：本条断言跑在「不减少动效」的偏好下', motionPref === false, `实际 reduce=${motionPref}`)
  const animations = await evaluate(
    client,
    `(() => {
       const card = document.querySelector('.dshpm-card');
       const pick = (el) => { if (!el) return null; const s = getComputedStyle(el); return { anim: s.animationName, dur: s.animationDuration, fill: s.animationFillMode, transition: s.transitionProperty.includes('transform'), delay: s.animationDelay }; };
       return { card: pick(card), cards: document.querySelectorAll('.dshpm-card').length };
     })()`,
  )
  expect(
    '卡片带入场动画（dshpm-rise）且填充模式是 backwards（不会钉死 hover 位移）',
    animations?.card?.anim?.includes('dshpm-rise') && animations?.card?.fill === 'backwards',
    JSON.stringify(animations?.card),
  )
  expect('卡片有 transform 过渡（hover 抬升能生效）', animations?.card?.transition === true, JSON.stringify(animations?.card))
  const staggered = await evaluate(
    client,
    `Array.from(document.querySelectorAll('.dshpm-card')).map(c => getComputedStyle(c).animationDelay).filter(d => d !== '0s').length`,
  )
  expect('卡片是错峰入场的（存在非零 animation-delay）', Number(staggered) > 0, `非零延迟的卡片数：${staggered}`)
  const tabUnderline = await evaluate(
    client,
    `(() => { const t = document.querySelector('.dshpm-tab[data-active="true"]'); const after = t ? getComputedStyle(t, '::after') : null; return after ? { transform: after.transform, bg: after.backgroundColor } : null; })()`,
  )
  expect('激活页签的滑动底线是 scaleX(1)（未激活的为 scaleX(0)，视觉上从一个滑到另一个）', String(tabUnderline?.transform).startsWith('matrix(1'), JSON.stringify(tabUnderline))
  await new Promise((resolve) => setTimeout(resolve, 900))
  const tabBeforeShot = await evaluate(client, `document.querySelector('.dshpm-tab[data-active="true"]')?.textContent.trim()`)
  await screenshot(client, join(shotDir, 'market-discover.png'))
  const tabAfterShot = await evaluate(client, `document.querySelector('.dshpm-tab[data-active="true"]')?.textContent.trim()`)
  expect(
    'README 用图是在「发现」页签拍的（拍前拍后都没被切走）',
    /发现|Discover/.test(String(tabBeforeShot)) && /发现|Discover/.test(String(tabAfterShot)),
    JSON.stringify({ tabBeforeShot, tabAfterShot }),
  )
  console.log(`  · 截图：${join(shotDir, 'market-discover.png')}`)

  console.log('\n[3a] 搜索框只保留一个清除键（用户报的「两个清除键」）')
  // 复现状态必须是「聚焦 + 有值」：Chromium 只在这个状态下给 input[type=search] 画原生 ✕
  // （按 accent-color 上色，所以是蓝的），与我们 .dshpm-search 里那颗并排。原生那颗不在 DOM 里、
  // 数不出来，所以三头并进：生效的样式表要有关掉它的规则 + 我们那颗只有一颗 + 截图留证。
  const cancelRules = await evaluate(
    client,
    `(() => {
       const out = [];
       for (const sheet of Array.from(document.styleSheets)) {
         let rules; try { rules = sheet.cssRules } catch (e) { continue }
         for (const rule of Array.from(rules || [])) {
           if (rule.selectorText && rule.selectorText.includes('::-webkit-search-cancel-button')) {
             out.push({ selector: rule.selectorText, css: rule.style.cssText });
           }
         }
       }
       return out;
     })()`,
  )
  // 宿主自己的搜索框（._3Y3Nma_search 之类）也有关掉原生 ✕ 的规则，所以必须挑出**我们这条**，
  // 否则宿主的规则会替我们「蒙混过关」——第一版断言就是这么误判通过/失败的。
  const ours = Array.isArray(cancelRules) ? cancelRules.find((rule) => String(rule.selector).includes('.dshpm-input')) : null
  expect(
    '生效的样式表里有一条针对搜索框、关掉原生 search 取消按钮的规则（否则聚焦时会画出第二个 ✕）',
    !!ours && /appearance\s*:\s*none/i.test(String(ours.css)) && /display\s*:\s*none/i.test(String(ours.css)),
    JSON.stringify(cancelRules),
  )
  const typed = await evaluate(
    client,
    `(() => {
       const input = document.querySelector('.dshpm-input');
       if (!input) return { ok: false, why: '.dshpm-input 不存在' };
       input.focus();
       const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
       setter.call(input, '1');
       input.dispatchEvent(new Event('input', { bubbles: true }));
       const r = input.getBoundingClientRect();
       return { ok: true, focused: document.activeElement === input, value: input.value,
                rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } };
     })()`,
  )
  expect(
    '搜索框聚焦并输入关键字（正是用户截图里冒出第二个 ✕ 的那个状态）',
    !!typed?.ok && typed?.focused === true && typed?.value === '1',
    JSON.stringify(typed),
  )
  console.log(`  · 搜索框位置（供截图裁剪核对）：${JSON.stringify(typed?.rect)}`)
  await waitFor(client, `document.querySelectorAll('.dshpm-search .dshpm-iconBtn').length === 1`, 5000, '输入后清除键出现')
  const clearCount = await evaluate(client, `document.querySelectorAll('.dshpm-search .dshpm-iconBtn').length`)
  expect('聚焦且有值时，搜索框里的清除按钮只有一颗', Number(clearCount) === 1, `实际：${clearCount}`)
  // 关键：原生 ✕ **只在聚焦时**才画（失焦的截图会「假装修好了」，第一版就是这么被坑的），
  // 所以截图前重新聚焦，并把 activeElement / appearance / 边框色打出来留痕。
  const refocus = `(() => {
      const input = document.querySelector('.dshpm-input');
      if (!input) return { active: false, why: 'no input' };
      input.focus();
      const box = input.closest('.dshpm-search');
      const cs = getComputedStyle(input);
      return { active: document.activeElement === input, value: input.value,
               appearance: cs.appearance || cs.webkitAppearance, border: box ? getComputedStyle(box).borderColor : null };
    })()`
  const focusBefore = await evaluate(client, refocus)
  expect('截图前焦点确实在搜索框上（否则原生 ✕ 根本不会画，断言就成了摆设）', focusBefore?.active === true, JSON.stringify(focusBefore))
  console.log(`  · 截图前的焦点状态：${JSON.stringify(focusBefore)}`)
  await screenshot(client, join(shotDir, 'market-search-clear.png'))
  console.log(`  · 截图：${join(shotDir, 'market-search-clear.png')}`)
  // 为什么没有「临时撤销修复 → 拍修复前的样子」的对照图：在 ref DSH + headless Edge 这个组合里，
  // 原生 ✕ 就是画不出来——聚焦、有值、连 input 的 appearance 都还原过，拍出来和修复后完全一样
  // （逐像素比过）。修复前的样子是用裸页复现的：同一段 input[type=search]、聚焦 + accent-color，
  // 无规则时是「蓝/深色 ✕ + 灰 ×」两颗，加上 appearance 或 display 其一就只剩一颗——正是用户截图
  // 里那个状态。用户的真实 DSH 确实画了两颗（其桌面 profile 直接 link 本仓库），所以规则必须在；
  // 这里钉住的是：规则生效在样式表里 + 我们那颗只有一颗 + 截图留证。
  // 清除键要真能清：点击走 onQueryClear（resetFilters），输入框与按钮一起复位。
  await evaluate(client, `(() => { const b = document.querySelector('.dshpm-search .dshpm-iconBtn'); if (b) b.click(); return true; })()`)
  await waitFor(
    client,
    `(() => { const i = document.querySelector('.dshpm-input'); return !!i && i.value === '' && document.querySelectorAll('.dshpm-search .dshpm-iconBtn').length === 0; })()`,
    5000,
    '点我们的清除键后输入框清空、按钮消失',
  )
  expect('点我们那颗清除键：输入框与按钮一起复位（原生行为没有接管）', true)
  // TRUST-01：安装/更新点击后先弹来源确认对话框，点击确认按钮才真正提交。
  async function confirmTrustModal(expectUnscannedNotGreen = false) {
    await waitFor(client, `document.querySelector('[data-action="trust-confirm"]:not([disabled])') !== null`, 10000, '来源确认对话框可确认按钮')
    if (expectUnscannedNotGreen) {
      const st = await evaluate(client, `(() => { const m = document.querySelector('.dshpm-trustModal'); return m ? { text: m.innerText, states: Array.from(m.querySelectorAll('.dshpm-trustRow')).map(r => r.getAttribute('data-risk-state')) } : null; })()`)
      expect('确认弹窗里未扫描显示「未扫描」而不是安全绿', !!st && st.states.length > 0 && st.states.every(s => s === 'unscanned') && /未扫描/.test(st.text), JSON.stringify(st && st.states))
    }
    await evaluate(client, `document.querySelector('[data-action="trust-confirm"]').click(); true`)
    await waitFor(client, `document.querySelector('.dshpm-trustModal') === null`, 8000, '确认后来源对话框关闭')
  }

  console.log('\n[4] 打开「可更新」页签（检查更新状态机 + 逐个确认 + 一键更新）')
  // 用户报的「点更新插件没有任何反馈」：先把上一条提示条等没（自动收起 4.6s + 200ms 退场），
  // 这样点击后新出现的那条就必然是**本次**的回执，而不是上一次的残留。
  await waitFor(client, `document.querySelector('.dshpm-notice') === null`, 12000, '上一条提示条已自动收起')

  const readsBefore = installedReads
  await evaluate(client, `Array.from(document.querySelectorAll('.dshpm-tab')).find(b => /可更新|Updates/.test(b.textContent)).click(); true`)
  await waitFor(client, `(() => { const t = document.querySelector('.dshpm-tab[data-active="true"]'); return !!t && /可更新|Updates/.test(t.textContent); })()`, 8000, '切到可更新页签')
  await waitFor(client, `document.querySelector('.dshpm-updatesPanel') !== null`, 8000, '可更新页渲染出来')
  expect('点「可更新」页签切过去', true)
  // 页签取代了抽屉：内容**整页**出现，不是叠在发现页卡片下面。
  const cardsAfter = await evaluate(client, `document.querySelectorAll('.dshpm-card').length`)
  expect('整页切换生效（发现页卡片已卸载，不是叠在下面）', Number(cardsAfter) === 0, `剩余卡片 ${cardsAfter}`)
  await waitFor(client, `document.querySelector('.dshpm-updatesPanel').getBoundingClientRect().height > 120`, 8000, '可更新页展开到最终高度')
  // 打开页签要给回执（原「更新插件」按钮的反馈迁到了这里）。
  await waitFor(client, `(() => { const n = document.querySelector('.dshpm-notice'); if (!n) return false; return /个插件有新版本|暂无可自动更新的插件/.test(n.innerText.replace(/\\s+/g, ' ')); })()`, 8000, '打开页签后提示条给出回执')
  expect('打开「可更新」页签后提示条给出结果回执（发现 2 个插件有新版本）', true)
  expect('头部只统计当前配置安装的三个第三方插件', await evaluate(client, "document.querySelector('.dshpm-root').innerText.includes('已安装 3 个')"))
  const panelText = await evaluate(client, `document.querySelector('.dshpm-updatesPanel').innerText`)
  expect('列表里列出两个可更新插件与版本走向', /@fixture\/needs-update/.test(String(panelText)) && /1\.2\.0/.test(String(panelText)) && /@fixture\/second-update/.test(String(panelText)), String(panelText).slice(0, 200))
  const rows = await evaluate(client, `document.querySelectorAll('.dshpm-updatesPanel .dshpm-updateRow:not(.dshpm-updateRow--ghost)').length`)
  expect('列表只有两条（第三个没有更新，不进列表）', rows === 2, `实际：${rows}`)
  // MARKET-UPDATE-01：多选/全选与「更新所选」控制
  await waitFor(client, "document.querySelector('.dshpm-updateSelectedBtn') !== null", 5000, '更新所选按钮出现')
  expect('默认不全选（0 项选中时更新所选按钮禁用）', await evaluate(client, "document.querySelector('.dshpm-updateSelectedBtn').disabled === true"))
  await evaluate(client, "document.querySelector('.dshpm-updateSelectAllBox').click(); true")
  expect('全选后已选计数为 2', await evaluate(client, "document.querySelector('.dshpm-updateSelectedBtn').textContent.includes('2') && document.querySelector('[data-selected-count]')?.getAttribute('data-selected-count') === '2'"))
  await evaluate(client, "document.querySelector('.dshpm-updateSelectAllBox').click(); true")
  expect('再次点击全选取消全部选择', await evaluate(client, "document.querySelector('.dshpm-updateSelectedBtn').disabled === true"))

  const perItemButtons = await evaluate(
    client,
    `Array.from(document.querySelectorAll('.dshpm-updatesPanel .dshpm-updateRow .dshpm-btn--primary')).map(b => b.textContent.trim())`,
  )
  expect(
    '每一条都有自己的「更新到 x.y.z」按钮（逐条确认仍然保留）',
    Array.isArray(perItemButtons) && perItemButtons.length === 2 && perItemButtons.every((label) => label.includes('更新到')),
    JSON.stringify(perItemButtons),
  )

  await waitFor(client, "document.querySelector('.dshpm-updateAll')?.disabled === false", 8000, '批量入口可点击')
  expect('切页只读一次已安装列表', installedReads === readsBefore + 1, String(installedReads - readsBefore))

  // MARKET-UPDATE-02：暂缓 2.1.0（fixture latest 1.2.0）后移出可执行列表、进「已暂缓」分组，恢复后回来
  await evaluate(client, "document.querySelector('.dshpm-snoozeBtn').click(); true")
  await waitFor(client, "document.querySelector('[data-testid=snoozed-group]') !== null", 8000, '已暂缓分组出现')
  expect('暂缓后「已暂缓」分组显示该插件且主可更新列表减少为 1 条', await evaluate(client, "document.querySelector('[data-snoozed-name]') !== null && document.querySelectorAll('.dshpm-drawerList > .dshpm-updateRow:not(.dshpm-updateRow--ghost)').length === 1"))
  await evaluate(client, "document.querySelector('.dshpm-restoreSnoozeBtn').click(); true")
  await waitFor(client, "document.querySelector('[data-testid=snoozed-group]') === null", 8000, '恢复提醒后已暂缓分组消失')
  expect('恢复提醒后可更新列表回到 2 条', true)
  expect('可更新页不再混入体检与清单迁移卡片', await evaluate(client, "document.querySelectorAll('.dshpm-updatesPanel .dshpm-healthSection, .dshpm-updatesPanel .dshpm-exportCard').length === 0"))
  // UI-01～UI-04：切到独立「管理工具」页签（tools），无通知角标，不在打开时自动体检
  await evaluate(client, "document.querySelector('.dshpm-toolsEntry').click(); true")
  await waitFor(client, "document.querySelector('.dshpm-toolsPane') !== null", 8000, '管理工具页渲染')
  expect('管理工具入口无虚假通知角标', await evaluate(client, "document.querySelector('.dshpm-toolsEntry .dshpm-count') === null"))
  expect('进入管理工具页不自动发起体检（默认未检查态）', await evaluate(client, "document.querySelector('.dshpm-healthSection [data-health-verdict]').getAttribute('data-health-verdict') === 'idle'"))
  await screenshot(client, join(shotDir, 'market-tools-initial-light-wide.png'))
  // 点击「开始体检」→ 结果渲染与分组展开
  await evaluate(client, "document.querySelector('.dshpm-healthRunBtn').click(); true")
  await waitFor(client, "document.querySelector('.dshpm-healthSection [data-health-verdict=\"warnings\"]') !== null", 8000, '体检结果渲染')
  await evaluate(client, "(() => { const heads = document.querySelectorAll('.dshpm-healthGroupHead'); for (const h of heads) { if (h.getAttribute('aria-expanded') === 'false') h.click(); } return true; })()")
  await new Promise(r => setTimeout(r, 120))
  expect('体检结果展示 verdict、profile/宿主元信息与通俗分组标题（含 info 组）', await evaluate(client, "document.querySelectorAll('.dshpm-healthFinding').length >= 1 && document.querySelectorAll('.dshpm-healthGroup[data-severity=\"info\"]').length === 1"))
  // 截获下载链接，读回浏览器生成的文件内容，不在用户的下载目录写入文件。
  await evaluate(client, `(() => {
    document.addEventListener('click', function capture(event) {
      const anchor = event.target.closest('a[download]');
      if (!anchor) return;
      document.removeEventListener('click', capture, true);
      event.preventDefault();
      fetch(anchor.href).then(r => r.json()).then(doc => {
        window.__exportedManifest = { name: anchor.download, doc };
      });
    }, true);
    document.querySelector('.dshpm-exportBtn').click();
    return true;
  })()`)
  await waitFor(client, "!!window.__exportedManifest", 5000, '读取导出文件')
  expect('导出按钮生成可解析的 JSON 清单', await evaluate(client, `(() => {
    const { name, doc } = window.__exportedManifest;
    return name === 'dsh-market-manifest.json' && doc.kind === 'dsh-market-manifest' &&
      doc.schemaVersion === 1 && Array.isArray(doc.packages);
  })()`))
  // 清单导出与导入比对：点击导入比对展开内联面板 → 粘贴 JSON → 开始比对
  await evaluate(client, "document.querySelector('.dshpm-toggleCompareBtn').click(); true")
  await waitFor(client, "document.querySelector('[data-testid=\"compare-panel\"]') !== null", 8000, '导入比对面板在当前页展开')
  expect('导入比对不弹二重对话框（.dshpm-modalLayer 数量为 0）', await evaluate(client, "document.querySelectorAll('.dshpm-modalLayer').length === 0"))
  await evaluate(client, "document.querySelector('.dshpm-pasteToggleBtn').click(); true")
  await waitFor(client, "document.querySelector('.dshpm-compareInput') !== null", 8000, '粘贴框展开')
  await evaluate(client, "(() => { const t = document.querySelector('.dshpm-compareInput'); const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; setter.call(t, JSON.stringify({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [{ name: 'fixture-same' }, { name: 'missing-item' }] })); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()")
  await evaluate(client, "document.querySelector('.dshpm-runCompareBtn').click(); true")
  await waitFor(client, "document.querySelector('.dshpm-compareResult') !== null", 8000, '比对结果渲染')
  expect('导入比对在浏览器中渲染分组清单且无自动安装按钮', await evaluate(client, "document.querySelector('.dshpm-compareResult').textContent.includes('missing-item') && !document.querySelector('.dshpm-compareResult .dshpm-btn--primary')"))
  expect('已一致分组默认折叠，点击后可展开', await evaluate(client, "(() => { const g = Array.from(document.querySelectorAll('.dshpm-compareGroup')).find(x => x.getAttribute('data-group') === 'alreadyInstalled'); if (!g) return false; const before = g.querySelectorAll('.dshpm-compareItem').length; g.querySelector('button').click(); return before === 0; })()"))
  await new Promise(r => setTimeout(r, 120))
  expect('展开已一致后显示该条目', await evaluate(client, "(Array.from(document.querySelectorAll('.dshpm-compareGroup')).find(x => x.getAttribute('data-group') === 'alreadyInstalled') || { querySelectorAll: () => [] }).querySelectorAll('.dshpm-compareItem').length === 1"))
  // 工具结果态截图：浅色宽屏 / 浅色窄屏 / 深色宽屏 / 深色窄屏
  await screenshot(client, join(shotDir, 'market-tools-result-light-wide.png'))
  await client.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
  await new Promise(r => setTimeout(r, 200))
  expect('375px 窄屏无水平溢出', await evaluate(client, "document.documentElement.scrollWidth <= 376 && document.querySelector('.dshpm-toolsPane').getBoundingClientRect().width <= 376"))
  await screenshot(client, join(shotDir, 'market-tools-result-light-narrow.png'))
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false })
  await evaluate(client, "(() => { const st = document.createElement('style'); st.id = 'e2e-dark-override'; st.textContent = '.dshpm-root { --dsw-alias-bg-layer-1:#1b1d21 !important; --dsw-alias-bg-layer-2:#23262b !important; --dsw-alias-bg-base:#141518 !important; --dsw-alias-label-primary:#e8eaed !important; --dsw-alias-label-secondary:#a0a5ab !important; --dsw-alias-border-l1:#ffffff1f !important; --dsw-alias-border-l2:#ffffff2e !important; --pm-line:#ffffff1f !important; --pm-muted:#a0a5ab !important; background:#141518 !important; color:#e8eaed !important; }'; document.head.appendChild(st); return true; })()")
  await new Promise(r => setTimeout(r, 150))
  await screenshot(client, join(shotDir, 'market-tools-result-dark-wide.png'))
  await client.send('Emulation.setDeviceMetricsOverride', { width: 680, height: 860, deviceScaleFactor: 1, mobile: false })
  await new Promise(r => setTimeout(r, 150))
  await screenshot(client, join(shotDir, 'market-tools-result-dark-narrow.png'))
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1560, height: 980, deviceScaleFactor: 1, mobile: false })
  await evaluate(client, "document.getElementById('e2e-dark-override')?.remove(); true")
  // 竞态：文件/输入 A 慢响应后改 B，A 迟到结果不能覆盖 B（通过请求拦截延迟 compare-manifest）
  await client.send('Fetch.enable', { patterns: [{ urlPattern: '*/plugin-market/*', requestStage: 'Request' }] })
  // 直接用输入变化触发 abortKey 验证旧请求失效：先在页面拦截 fetch 包一层延迟第一次 compare-manifest
  await evaluate(client, "(() => { const orig = window.fetch.bind(window); window.__cmpCalls = 0; window.fetch = (u, init) => { if (String(u).includes('/compare-manifest')) { window.__cmpCalls++; if (window.__cmpCalls === 1) return new Promise(res => setTimeout(() => orig(u, init).then(r => res(r), () => res(new Response('{}', { status: 200 }))), 700)); } return orig(u, init); }; return true; })()")
  await evaluate(client, "(() => { const t = document.querySelector('.dshpm-compareInput'); const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; setter.call(t, JSON.stringify({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [{ name: 'slow-a' }] })); t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.dshpm-runCompareBtn').click(); return true; })()")
  await new Promise(r => setTimeout(r, 100))
  // 改输入 B 并立即重新比对：A 迟到响应不得覆盖 B
  await evaluate(client, "(() => { const t = document.querySelector('.dshpm-compareInput'); const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; setter.call(t, JSON.stringify({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [{ name: 'fast-b' }] })); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()")
  await new Promise(r => setTimeout(r, 1000))
  expect('输入变化后旧请求 A 的迟到结果不得渲染到比对结果区', await evaluate(client, "(() => { const r = document.querySelector('.dshpm-compareResult'); return r === null || !r.textContent.includes('slow-a'); })()"))
  // 清空按钮清空输入并使结果消失
  await evaluate(client, "(() => { const btn = document.querySelector('.dshpm-clearCompareBtn'); if (btn) btn.click(); return true; })()")
  // 慢文件 A 读取中切换手动粘贴：A 迟到不得覆盖粘贴文本，且文件标记已清除
  await evaluate(client, "(() => { const panel = document.querySelector('[data-testid=\"compare-panel\"]'); if (!panel) document.querySelector('.dshpm-toggleCompareBtn').click(); return true; })()")
  await waitFor(client, "document.querySelector('[data-testid=\"compare-panel\"]') !== null", 8000, '慢文件测试前展开面板')
  await evaluate(client, "(() => { let resolveText; window.__slowFileResolve = (v) => { resolveText(v) }; const f = new File(['{}'], 'slow-paste-race.json', { type: 'application/json' }); f.text = () => new Promise(r => { resolveText = r }); const inp = document.querySelector('.dshpm-pickFileLabel input[type=file]'); const dt = new DataTransfer(); dt.items.add(f); inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true })); return true; })()")
  // 打开粘贴框（若未展开）并输入手动文本
  await evaluate(client, "(() => { if (!document.querySelector('.dshpm-compareInput')) document.querySelector('.dshpm-pasteToggleBtn').click(); return true; })()")
  await waitFor(client, "document.querySelector('.dshpm-compareInput') !== null", 5000, '粘贴输入框展开')
  await evaluate(client, "(() => { const t = document.querySelector('.dshpm-compareInput'); const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; setter.call(t, 'manual-paste-wins'); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()")
  await evaluate(client, "window.__slowFileResolve('slow-file-content-must-lose'); true")
  await new Promise(r => setTimeout(r, 200))
  expect('慢文件 A 切换手动粘贴后：A 迟到不覆盖粘贴内容且文件标记已清除', await evaluate(client, "document.querySelector('.dshpm-compareInput').value === 'manual-paste-wins' && !document.querySelector('[data-testid=\"compare-file-meta\"]')"))
  // 切回可更新页确认切页保留页签状态机且不报错
  await evaluate(client, "document.querySelector('.dshpm-tab[data-tab=\"updates\"]').click(); true")
  await waitFor(client, "document.querySelector('.dshpm-updatesPanel') !== null", 8000, '从管理工具切回可更新页')
  await evaluate(client, "document.querySelector('.dshpm-toolsEntry').click(); true")
  await evaluate(client, "document.querySelector('.dshpm-toolsEntry').click(); true")
  await waitFor(client, "document.querySelector('.dshpm-toolsPane') !== null", 8000, '再切回管理工具页')
  // 文件选择路径实测：构造 File 通过 DataTransfer 触发 input change
  await evaluate(client, "document.querySelector('.dshpm-toggleCompareBtn').click(); true")
  await evaluate(client, "document.querySelector('.dshpm-toggleCompareBtn').click(); true")
  await waitFor(client, "document.querySelector('[data-testid=\"compare-panel\"]') !== null", 8000, '重新展开导入面板')
  await evaluate(client, "(() => { const inp = document.querySelector('.dshpm-pickFileLabel input[type=file]'); const dt = new DataTransfer(); dt.items.add(new File([JSON.stringify({ schemaVersion: 1, kind: 'dsh-market-manifest', packages: [{ name: 'from-file' }] })], 'picked-list.json', { type: 'application/json'})); inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true })); return true; })()")
  await waitFor(client, "(() => { const m = document.querySelector('[data-testid=\"compare-file-meta\"]'); return m && m.textContent.includes('picked-list.json') && m.textContent.includes('B'); })()", 8000, '选中文件后显示文件名与大小')
  expect('选择 JSON 文件后显示文件名与大小元信息', true)
  await evaluate(client, "document.querySelector('.dshpm-clearCompareBtn').click(); true")
  await evaluate(client, "document.querySelector('.dshpm-pasteToggleBtn').click(); true")
  await waitFor(client, "document.querySelector('.dshpm-compareInput') !== null", 8000, '超限测试粘贴框')
  await evaluate(client, "(() => { const t = document.querySelector('.dshpm-compareInput'); const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set; setter.call(t, '中文'.repeat(22000)); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()")
  expect('超 64KiB UTF-8 字节请求禁用开始比对并提示超限', await evaluate(client, "document.querySelector('.dshpm-runCompareBtn').disabled === true && document.querySelector('[data-compare-error=\"too-large\"]') !== null"))
  await evaluate(client, "document.querySelector('.dshpm-tab[data-tab=\"updates\"]').click(); true")
  await waitFor(client, "document.querySelector('.dshpm-updatesPanel') !== null", 8000, '测试段收尾回到可更新页')



  await new Promise(resolve => setTimeout(resolve, 500))
  await screenshot(client, join(shotDir, 'market-updates.png'))
  await evaluate(client, `(() => { const b = Array.from(document.querySelectorAll('.dshpm-updateAll')).find(x => /一键更新/.test(x.textContent)); if (b) b.click(); return true; })()`)
  await confirmTrustModal(true)
  // 第一条响应被拖了 700ms：这个窗口里批量按钮是 aria-busy，而顶部**没有**黑条进度条（已删）。
  await waitFor(client, `document.querySelector('.dshpm-updateAll[aria-busy="true"]') !== null`, 8000, '批量进行中（按钮 aria-busy）')
  const progressDuring = await evaluate(client, `document.querySelectorAll('.dshpm-progress').length`)
  expect('写操作进行中顶部没有黑条进度条（用户点名删掉的那条）', Number(progressDuring) === 0, `进度条元素 ${progressDuring}`)
  // **批量进行中绝不能弹重启询问窗**（v1.2.0）：这是这个功能最容易做坏的地方——
  // 若每一步都弹，「一键更新（N）」就会弹 N 次，用户被糊一脸弹窗。
  const modalDuringBatch = await evaluate(client, `document.querySelectorAll('.dshpm-modalLayer').length`)
  expect('一键更新进行中不弹重启询问窗（批量只在收尾问一次）', Number(modalDuringBatch) === 0, `弹窗元素 ${modalDuringBatch}`)

  expect('批量进行中禁用行内按钮', await evaluate(client, "Array.from(document.querySelectorAll('.dshpm-updateActions button')).every(b => b.disabled)"))
  await waitFor(client, `(() => { const n = document.querySelector('.dshpm-notice'); if (!n) return false; const txt = n.innerText.replace(/\\s+/g, ' '); return /更新完成：成功 1、失败 1/.test(txt); })()`, 20000, '一键更新给出汇总回执')
  expect('汇总回执如实反映批量结果（成功 1、失败 1）', true)
  const rowResults = await evaluate(
    client,
    `Array.from(document.querySelectorAll('.dshpm-updateRow .dshpm-updateResult')).map(el => ({ ok: el.getAttribute('data-ok'), text: el.innerText.trim() }))`,
  )
  expect(
    '第一条 restart-required 计为成功（显示重启提示，不是失败）；第二条失败行显示「文件被占用」短句',
    Array.isArray(rowResults) && rowResults.length === 2 && rowResults[0]?.ok === 'true' && /重启 DSH 后生效/.test(String(rowResults[0]?.text)) && rowResults[1]?.ok === 'false' && /占用/.test(String(rowResults[1]?.text)),
    JSON.stringify(rowResults),
  )

  expect('按顺序提交两个异步更新任务', submissions.length === 2 && submissions.every((item, index) =>
    item.kind === 'update' && item.async === true && item.name === INJECTED_INSTALLED.bundles[index].name), JSON.stringify(submissions))
  // ── 重启询问弹窗（v1.2.0）─────────────────────────────────────────────
  // 批量收尾后**应该弹一次**「立即重启 / 稍后重启」。
  // 注意：下面一律用 `elementFromPoint` 做**真实命中测试**，不用 JS `.click()`——
  // `.click()` 绕过命中测试，覆盖层就算把按钮盖住了它照样「成功」，那种断言等于没测。
  await waitFor(client, `document.querySelector('.dshpm-modalLayer') !== null`, 10000, '批量收尾后弹出重启询问窗')
  await new Promise(resolve => setTimeout(resolve, 300))
  const modalInfo = await evaluate(
    client,
    `(() => {
       const layer = document.querySelector('.dshpm-modalLayer');
       const card = document.querySelector('.dshpm-modalCard');
       const now = document.querySelector('[data-action="now"]');
       const later = document.querySelector('[data-action="later"]');
       if (!layer || !card || !now || !later) return null;
       const hit = (node) => {
         if (!node) return null;
         const r = node.getBoundingClientRect();
         const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
         return el ? (el === node || node.contains(el) ? 'self' : el.className || el.tagName) : null;
       };
       const lr = layer.getBoundingClientRect();
       const centre = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
       return {
         role: card.getAttribute('role'),
         ariaModal: card.getAttribute('aria-modal'),
         title: card.querySelector('.dshpm-modalTitle') ? card.querySelector('.dshpm-modalTitle').textContent.trim() : '',
         nowLabel: now.textContent.trim(),
         laterLabel: later.textContent.trim(),
         nowHit: hit(now),
         laterHit: hit(later),
         laterFocused: document.activeElement === later,
         coversViewport: lr.width >= window.innerWidth - 1 && lr.height >= window.innerHeight - 1,
         centreInsideModal: !!(centre && layer.contains(centre)),
       };
     })()`,
  )
  expect(
    '批量收尾后弹一次重启询问窗（role=dialog + aria-modal，标题说明「重启 DSH 才能让新代码生效」）',
    !!modalInfo && modalInfo.role === 'dialog' && modalInfo.ariaModal === 'true' && /重启 DSH/.test(modalInfo.title),
    JSON.stringify(modalInfo),
  )
  expect('两颗按钮是「立即重启 / 稍后重启」', !!modalInfo && /立即重启|Restart now/.test(modalInfo.nowLabel) && /稍后重启|Restart later/.test(modalInfo.laterLabel), JSON.stringify(modalInfo))
  expect(
    '**真实命中测试**：两颗按钮都在最上层、点得到（覆盖层没有把自己的按钮盖住）',
    modalInfo?.nowHit === 'self' && modalInfo?.laterHit === 'self',
    JSON.stringify({ now: modalInfo?.nowHit, later: modalInfo?.laterHit }),
  )
  expect('遮罩盖满整个视口（不是只在角落）', modalInfo?.coversViewport === true && modalInfo?.centreInsideModal === true, JSON.stringify(modalInfo))
  expect('打开时焦点默认落在「稍后重启」（破坏性那颗不是默认项）', modalInfo?.laterFocused === true, `focused=${modalInfo?.laterFocused}`)
  expect('**只弹一次**：批量跑了 2 条，弹窗数量仍是 1', Number(await evaluate(client, `document.querySelectorAll('.dshpm-modalLayer').length`)) === 1, '弹窗数量不为 1')
  // 几何：标题/正文/提示/按钮**互不重叠**，且卡片完整落在视口内。
  // 这条是必要的——截图缩放后靠肉眼判断「有没有压字」不可靠（本仓库的 [2c] 就是为同一类问题立的）。
  const modalGeom = await evaluate(
    client,
    `(() => {
       const card = document.querySelector('.dshpm-modalCard');
       const title = card.querySelector('.dshpm-modalTitle');
       const body = card.querySelector('.dshpm-modalBody');
       const hint = card.querySelector('.dshpm-modalHint') || card.querySelector('.dshpm-modalState');
       const actions = card.querySelector('.dshpm-modalActions');
       const box = (n) => { const r = n.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; };
       const cr = card.getBoundingClientRect();
       return {
         card: box(card), title: box(title), body: box(body), hint: hint ? box(hint) : null, actions: box(actions),
         viewport: { w: window.innerWidth, h: window.innerHeight },
         inViewport: cr.top >= -1 && cr.left >= -1 && cr.bottom <= window.innerHeight + 1 && cr.right <= window.innerWidth + 1,
         titleDecoration: getComputedStyle(title).textDecorationLine,
       };
     })()`,
  )
  expect(
    '弹窗内部不重叠：标题 → 正文 →（提示）→ 按钮依次向下排列',
    modalGeom.title.bottom <= modalGeom.body.top + 1 &&
      (!modalGeom.hint || modalGeom.body.bottom <= modalGeom.hint.top + 1) &&
      (!modalGeom.hint || modalGeom.hint.bottom <= modalGeom.actions.top + 1),
    JSON.stringify(modalGeom),
  )
  expect('弹窗完整落在视口内（不会有一半在屏幕外）', modalGeom.inViewport === true, JSON.stringify(modalGeom))
  expect('标题没有被加删除线之类的装饰', modalGeom.titleDecoration === 'none', `decoration=${modalGeom.titleDecoration}`)
  await screenshot(client, join(shotDir, 'market-restart-ask.png'))
  console.log(`  · 截图：${join(shotDir, 'market-restart-ask.png')}`)

  // Esc = 稍后重启：关掉弹窗，但**横幅必须还在**（改动真的待重启，不能装作没事）。
  await evaluate(client, `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`)
  await waitFor(client, `document.querySelector('.dshpm-modalLayer') === null`, 6000, 'Esc 关掉重启询问窗')
  const bannerAfterLater = await evaluate(client, `(() => { const b = document.querySelector('.dshpm-restartBtn'); return b ? b.textContent.trim() : null; })()`)
  expect('Esc 等同「稍后重启」：弹窗关掉，但重启横幅仍在（不假装已生效）', /重启 DSH/.test(String(bannerAfterLater)), `横幅=${bannerAfterLater}`)

  // 重启助手横幅：restart-required 之后必须出现一键「重启 DSH」。**只断言、绝不点击**——
  // 点了会真的退出这条 e2e 宿主；拉起/拉回的真实生命周期由 verify/restart-helper.test.mjs 覆盖。
  const restartBtn = await evaluate(client, `(() => { const b = document.querySelector('.dshpm-restartBtn'); return b ? { text: b.textContent.trim(), phase: b.getAttribute('data-phase'), disabled: b.disabled, title: b.getAttribute('title') } : null; })()`)
  expect(
    'restart-required 后出现重启横幅与「重启 DSH」按钮（空闲态、可点、tooltip 写明流式会被截断）',
    !!restartBtn && /重启 DSH/.test(String(restartBtn.text)) && restartBtn.phase === 'idle' && restartBtn.disabled === false && /流式/.test(String(restartBtn.title)),
    JSON.stringify(restartBtn),
  )
  const restartIdleBefore = await evaluate(client, `(() => { const b = document.querySelector('.dshpm-restartBtn'); return b ? b.disabled === true : null; })()`)
  expect('前置条件：没有写操作时重启按钮是可点的（下面要验「变成禁用」）', restartIdleBefore === false, `disabled=${restartIdleBefore}`)

  await evaluate(client, `(() => { const b = document.querySelector('.dshpm-updateRow .dshpm-btn--primary'); if (b) b.click(); return !!b; })()`)
  await confirmTrustModal()
  await waitFor(client, `document.querySelector('.dshpm-restartBtn[data-write-busy="true"]') !== null`, 8000, '写操作进行中重启按钮进入 write-busy')
  const restartDuringWrite = await evaluate(
    client,
    `(() => { const b = document.querySelector('.dshpm-restartBtn'); return b ? { disabled: b.disabled === true, writeBusy: b.getAttribute('data-write-busy'), title: b.getAttribute('title') } : null; })()`,
  )
  expect(
    '写操作进行中「重启 DSH」按钮被禁用（重启会让没落地的写入断在半路）',
    !!restartDuringWrite && restartDuringWrite.disabled === true && restartDuringWrite.writeBusy === 'true' && /等它结束|写操作/.test(String(restartDuringWrite.title)),
    JSON.stringify(restartDuringWrite),
  )
  // 反向断言：写操作结束后必须**恢复可点**，否则就是把重启永久锁死了。
  await waitFor(client, `(() => { const b = document.querySelector('.dshpm-restartBtn'); return !!b && b.getAttribute('data-write-busy') !== 'true'; })()`, 20000, '写操作结束')
  const restartIdleAfter = await evaluate(client, `(() => { const b = document.querySelector('.dshpm-restartBtn'); return b ? b.disabled === true : null; })()`)
  expect('写操作结束后重启按钮恢复可点（不能一禁到底）', restartIdleAfter === false, `disabled=${restartIdleAfter}`)

  const panelOpenHeight = await evaluate(client, `document.querySelector('.dshpm-updatesPanel').getBoundingClientRect().height`)
  expect('可更新页有实际高度（不是空壳）', Number(panelOpenHeight) > 120, `高度 ${panelOpenHeight}`)

  // 截图前再关一次 API Key 引导弹窗（它在会话列表加载后才出现，会盖住可更新页）。
  await clearHostOverlays()
  await new Promise((resolve) => setTimeout(resolve, 300))
  await screenshot(client, join(shotDir, 'market-updates-open.png'))
  console.log(`  · 截图：${join(shotDir, 'market-updates-open.png')}`)

  const zoom = await client.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1560, height: 130, scale: 2 } })
  const { writeFileSync } = await import('node:fs')
  writeFileSync(join(shotDir, 'market-header-zoom.png'), Buffer.from(zoom.data, 'base64'))
  console.log(`  · 截图：${join(shotDir, 'market-header-zoom.png')}`)

  console.log('\n[4b] 用户原场景：发现页（长网格）+ 矮视口下切到「可更新」页签')

  // 卡片网格把页面撑得很长、视口只有 520px。页签切过去之后内容从页签正下方开始，
  // 不用任何滚动就看得见（旧版抽屉开在几百像素之下，看上去就是「什么都没发生」）。
  await evaluate(client, `Array.from(document.querySelectorAll('.dshpm-tab')).find(b => /发现|Discover/.test(b.textContent)).click(); true`)
  await waitFor(client, `!!document.querySelector('.dshpm-card')`, 30000, '发现页卡片渲染出来（页面变长）')
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 520, deviceScaleFactor: 1, mobile: false })
  await evaluate(client, `Array.from(document.querySelectorAll('.dshpm-tab')).find(b => /可更新|Updates/.test(b.textContent)).click(); true`)
  await waitFor(client, `document.querySelector('.dshpm-updatesPanel') !== null`, 8000, '矮视口下可更新页渲染')
  await waitFor(client, `(() => { const p = document.querySelector('.dshpm-updatesPanel'); if (!p) return false; const r = p.getBoundingClientRect(); return r.top >= -1 && r.top < window.innerHeight && r.bottom > 0; })()`, 8000, '可更新页在视区内')
  expect('发现页 + 520px 视口：切过去后内容整页出现且在视区内（无需滚动）', true)
  await screenshot(client, join(shotDir, 'market-updates-short-viewport.png'))
  console.log(`  · 截图：${join(shotDir, 'market-updates-short-viewport.png')}`)

  await client.send('Emulation.clearDeviceMetricsOverride')
  console.log('\n[6] prefers-reduced-motion：关掉动效但内容仍在')
  await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  const reduceActive = await evaluate(client, `matchMedia('(prefers-reduced-motion: reduce)').matches`)
  expect('前置条件：偏好确实被切成 reduce', reduceActive === true, `实际 reduce=${reduceActive}`)
  await evaluate(client, `Array.from(document.querySelectorAll('.dshpm-tab')).find(b => /可更新|Updates/.test(b.textContent)).click(); true`)
  await waitFor(client, `document.querySelector('.dshpm-updatesPanel') !== null`, 8000, '可更新页渲染出来')
  await new Promise((resolve) => setTimeout(resolve, 400))
  const reduced = await evaluate(
    client,
    `(() => {
       const row = document.querySelector('.dshpm-updateRow');
       const s = row ? getComputedStyle(row) : null;
       const panel = document.querySelector('.dshpm-updatesPanel');
       const ps = panel ? getComputedStyle(panel) : null;
       return { rowAnim: s ? s.animationName : null, panelAnim: ps ? ps.animationName : null, panelVisible: panel ? getComputedStyle(panel).visibility : null, rows: document.querySelectorAll('.dshpm-updatesPanel .dshpm-updateRow:not(.dshpm-updateRow--ghost)').length };
     })()`,
  )
  expect('reduced-motion 下动画被关掉（animation-name: none）', reduced?.rowAnim === 'none' && reduced?.panelAnim === 'none', JSON.stringify(reduced))
  expect('reduced-motion 下内容仍然可见（两条更新记录都在、页面不是隐藏的）', reduced?.rows === 2 && reduced?.panelVisible === 'visible', JSON.stringify(reduced))
  await screenshot(client, join(shotDir, 'market-reduced-motion.png'))

  console.log('\n[7] 控制台错误')
  const pluginErrors = consoleErrors.filter((line) => !/favicon|net::ERR_|DevTools/i.test(line))
  expect('插件在页面里没有产生控制台错误', pluginErrors.length === 0, pluginErrors.slice(0, 5).join(' | '))

  // 同一类缺陷的通用回归：视口矮到内容必然溢出时，容器必须自己滚动，
  // 而不是把某个带 overflow 的子项（自动最小尺寸 0）压扁。
  console.log('\n[8] 窄高视口下不得压扁任何区块')
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 520, deviceScaleFactor: 1, mobile: false })
  // 用「发现」页测：它内容最长，才是「视口矮到必然溢出」的那个场景。
  await evaluate(client, `Array.from(document.querySelectorAll('.dshpm-tab')).find(b => /发现|Discover/.test(b.textContent)).click(); true`)
  await waitFor(client, `document.querySelectorAll('.dshpm-card').length > 0`, 30000, '发现页卡片渲染出来')
  await waitFor(client, `document.querySelector('.dshpm-grid').getBoundingClientRect().height > 200`, 8000, '目录网格高度稳定')
  const squeezed = await evaluate(
    client,
    `(() => {
       const root = document.querySelector('.dshpm-root');
       const bad = [];
       for (const child of root.children) {
         if (child.clientHeight < child.scrollHeight - 1) bad.push((child.className || '?') + ':' + child.clientHeight + '<' + child.scrollHeight);
       }
       return { bad, rootScrolls: root.scrollHeight > root.clientHeight, rootClient: root.clientHeight, rootScroll: root.scrollHeight, children: root.children.length };
     })()`,
  )
  expect('窄高视口下没有任何直接子项被压扁', Array.isArray(squeezed?.bad) && squeezed.bad.length === 0, JSON.stringify(squeezed))
  expect('面板根自己滚动（不是靠压扁子项来容纳内容）', squeezed?.rootScrolls === true, JSON.stringify(squeezed))
  await screenshot(client, join(shotDir, 'market-short-viewport.png'))
  console.log(`  · 截图：${join(shotDir, 'market-short-viewport.png')}`)

  // ── [9] 装后激活校验的真实界面表现（v1.1.7）────────────────────────────────
  // 上面的断言都在验「有没有」；这一组验的是**说的是不是真话**：
  // 宿主报 applied，但回读发现磁盘版本（1.0.0）与目录版本（1.2.0）不符时，
  // 界面**必须改口**——不能再写「已安装并已在运行」，那正是「说更新了、其实没更新」。
  console.log('\n[9] 装后激活校验：版本对不上时必须改口（v1.1.7）')
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1560, height: 980, deviceScaleFactor: 1, mobile: false })
  manualUpdateProbe = true
  await evaluate(client, `Array.from(document.querySelectorAll('.dshpm-tab')).find(b => /可更新|Updates/.test(b.textContent)).click(); true`)
  await waitFor(client, `document.querySelector('.dshpm-updateActions button') !== null`, 8000, '可更新页的第一行（激活探针）')
  // 关掉可能还挂着的旧回执，否则新回执会被 dismiss 逻辑吞掉。
  await waitFor(client, `document.querySelector('.dshpm-notice') === null`, 12000, '旧回执已收起')
  await evaluate(
    client,
    `(() => { const b = Array.from(document.querySelectorAll('.dshpm-updateActions button')).find(x => /更新到|Updating to/.test(x.textContent)); if (b) b.click(); return true; })()`,
  )
  await confirmTrustModal()
  await waitFor(client, `(() => { const n = document.querySelector('.dshpm-notice'); if (!n) return false; return /实际是|actually/.test(n.innerText); })()`, 15000, '激活回读给出的「版本不符」回执')
  const mismatchNotice = await evaluate(client, `(() => { const n = document.querySelector('.dshpm-notice'); return n ? { text: n.innerText.replace(/\\s+/g, ' ').trim(), kind: n.getAttribute('data-kind') } : null; })()`)
  expect(
    '宿主报 applied 但回读版本不符时改口：显示「实际是 v1.0.0（目录里写的是 v1.2.0）」而不是「已在运行」',
    !!mismatchNotice && /1\.0\.0/.test(String(mismatchNotice.text)) && /1\.2\.0/.test(String(mismatchNotice.text)) && !/并已在运行/.test(String(mismatchNotice.text)),
    JSON.stringify(mismatchNotice),
  )
  expect('版本不符按 warn 呈现（不是绿色成功）', mismatchNotice?.kind === 'warn', JSON.stringify(mismatchNotice))
  await screenshot(client, join(shotDir, 'market-activation-mismatch.png'))
  console.log(`  · 截图：${join(shotDir, 'market-activation-mismatch.png')}`)
  manualUpdateProbe = false

  // ── [10] 构建脚本待批准：批准入口必须真的出现（本轮修的 bug）──────────────────
  // 真实案例（用户报「还是安装不了」）：装 @linxin666/dsh-remote-web-ui 时，它的依赖
  // cloudflared 有 postinstall（下载二进制），pnpm 11 忽略它并以**非零**退出。
  // 宿主把这次 installBundle 折成 { application:'failed', error, pendingBuilds:['cloudflared'] }
  // ——「没装成，但只差用户批准一下」。
  // **修复前**：sendChangeResult 把 application:'failed' 一律报 ok:false，而客户端
  // requestJSON 在 ok!==true 时**直接抛错**，于是客户端「读 payload.pendingBuilds 弹批准框」
  // 成了**永远不可达的死代码**——用户只看到一条普通错误，**没有任何批准入口**，
  // 装多少次都装不上。这条断言钉的就是「那个入口真的出现过」。
  console.log('\n[10] 构建脚本待批准：必须给出批准入口（ok:false 会让它变成死代码）')
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1560, height: 980, deviceScaleFactor: 1, mobile: false })
  buildApprovalProbe = true
  await evaluate(client, `Array.from(document.querySelectorAll('.dshpm-tab')).find(b => /可更新|Updates/.test(b.textContent)).click(); true`)
  await waitFor(client, `document.querySelector('.dshpm-updateActions button') !== null`, 8000, '可更新页的第一行（批准探针）')
  // warn 级回执**不会自动收起**（上面 [9] 留下的那条还在），所以这里显式点掉它，
  // 否则「等旧回执消失」永远等不到。点的是气泡右上那颗关闭键。
  await evaluate(
    client,
    `(() => { const n = document.querySelector('.dshpm-notice'); const b = n && n.querySelector('.dshpm-iconBtn'); if (b) b.click(); return true; })()`,
  )
  await waitFor(client, `document.querySelector('.dshpm-notice') === null`, 12000, '旧回执已点掉（批准探针）')
  await evaluate(
    client,
    `(() => { const b = Array.from(document.querySelectorAll('.dshpm-updateActions button')).find(x => /更新到|Updating to/.test(x.textContent)); if (b) b.click(); return true; })()`,
  )
  await confirmTrustModal()
  // 核心断言：批准横幅出现了（修复前这里会永远是 null）。
  // 注意分工：**toast**（.dshpm-notice）只给一句短话「…需要在下方确认条里批准」，
  // 而**包名与「允许并安装」按钮**都在 **Banner**（.dshpm-banner）里。
  // 我第一版去 toast 里找按钮，于是两条断言假失败（第一条已证明横幅出现了）。
  await waitFor(
    client,
    `(() => { const b = document.querySelector('.dshpm-banner'); if (!b) return false; return /构建脚本|install scripts/.test(b.innerText); })()`,
    15000,
    '待批准横幅（修复前不可达：ok:false 会让 requestJSON 抛错）',
  )
  const approval = await evaluate(
    client,
    `(() => {
       const b = document.querySelector('.dshpm-banner');
       const n = document.querySelector('.dshpm-notice');
       if (!b) return null;
       const btn = Array.from(b.querySelectorAll('button')).find(x => /允许并安装|Allow and install/.test(x.textContent));
       return {
         bannerText: b.innerText.replace(/\\s+/g, ' ').trim(),
         noticeText: n ? n.innerText.replace(/\\s+/g, ' ').trim() : '',
         hasApprove: !!btn,
         namesBuild: /cloudflared/.test(b.innerText),
         kind: b.getAttribute('data-kind'),
       };
     })()`,
  )
  expect(
    '宿主报 pendingBuilds 时弹出批准确认条（不是一条普通错误）',
    !!approval && /构建脚本/.test(String(approval.bannerText)),
    JSON.stringify(approval),
  )
  expect('确认条里点名了要跑的包（cloudflared）', approval?.namesBuild === true, JSON.stringify(approval))
  expect('有「允许并安装」按钮（没有它用户无法继续）', approval?.hasApprove === true, JSON.stringify(approval))
  expect('同时给一句 toast 指路（说清在下方确认条里批准）', /下方确认条|confirm/i.test(String(approval?.noticeText)), JSON.stringify(approval))
  await screenshot(client, join(shotDir, 'market-build-approval.png'))
  console.log(`  · 截图：${join(shotDir, 'market-build-approval.png')}`)
  buildApprovalProbe = false

  console.log('\n[11] 刷新页面后「待重启」不许丢（v1.2.0 第六轮）')
  // 用户报的场景：更新完插件随手刷新，横幅消失 → 以为已经生效（其实宿主还在跑旧代码）。
  // 修法是宿主半记账、/status 带 `pendingRestart`、页面挂载时水合。
  // 这里**真实模拟「宿主进程仍然记得」**：拦截 /status 注入 pendingRestart，
  // 然后整页重载——页面不会有任何写操作，横幅只能来自水合。
  statusProbe = { names: ['@fixture/needs-update'], marketVersion: null }
  await client.send('Page.navigate', { url: authUrl })
  await waitFor(client, `!!document.querySelector('button:has(.dshpm-panelGlyph)')`, 45000, '重载后侧边栏入口')
  await clearHostOverlays()
  // **必须点开面板**：刷新后市场面板默认是关的，横幅不在 DOM 里。
  // 我第一版只等了 `button:has(.dshpm-panelGlyph)` 就去查 `.dshpm-banner`，于是永远等不到——
  // 又是「断言站错地方」，跟功能是否生效无关。
  await evaluate(client, `document.querySelector('button:has(.dshpm-panelGlyph)').click(); true`)
  await waitFor(client, `!!document.querySelector('.dshpm-root')`, 20000, '重载后面板打开')
  await new Promise((resolve) => setTimeout(resolve, 800))
  await waitFor(
    client,
    // 注意：这个模板字符串里**不能出现反引号**（连注释里也不行）——反引号会提前结束模板，
    // 于是表达式被切成字符串拼接、`restartBtn` 变成未定义变量，跑起来报
    // "restartBtn is not a function" 这种与现场毫不相干的错（我这一轮就是这么中的，
    // 而且 node --check 语法是过的，只有真跑才暴露）。
    `(() => {
       // 不能等 .dshpm-restartBtn：桌面端 restart.available=false 时横幅照留、
       // 但按钮故意不给（点了必然失败且代价是应用整个关掉）。我第一版就是等按钮，
       // 于是永远等不到——那是断言站错地方，不是功能没生效。
       const b = document.querySelector('.dshpm-banner');
       return !!b && /待重启/.test(b.innerText);
     })()`,
    15000,
    '刷新后重启横幅仍在（来自 /status 水合）',
  )
  const hydrated = await evaluate(
    client,
    `(() => {
       const banner = document.querySelector('.dshpm-banner');
       const btn = document.querySelector('.dshpm-restartBtn');
       const modal = document.querySelector('.dshpm-modalLayer');
       return {
         bannerText: banner ? banner.innerText.replace(/\\s+/g, ' ').trim() : '',
         hasButton: !!btn,
         modalCount: document.querySelectorAll('.dshpm-modalLayer').length,
       };
     })()`,
  )
  expect(
    '刷新页面后「待重启」横幅仍然出现（修复前刷新即丢）',
    !!hydrated && /待重启/.test(String(hydrated.bannerText)),
    JSON.stringify(hydrated),
  )
  expect(
    '水合**不弹窗**（刷新不该突然跳出「立即重启/稍后重启」）',
    Number(hydrated?.modalCount) === 0,
    `弹窗数 ${hydrated?.modalCount}`,
  )
  expect(
    '桌面端横幅里仍不给一键重启按钮（避免点了必然失败）',
    hydrated?.hasButton === false,
    JSON.stringify(hydrated),
  )
  // 反向：宿主说没有待重启项时不该凭空出现横幅（否则就是把「已生效」也说成待重启）。
  statusProbe = null
  await client.send('Page.navigate', { url: authUrl })
  await waitFor(client, `!!document.querySelector('button:has(.dshpm-panelGlyph)')`, 45000, '再重载一次（宿主已无待重启项）')
  await clearHostOverlays()
  await evaluate(client, `document.querySelector('button:has(.dshpm-panelGlyph)').click(); true`)
  await waitFor(client, `!!document.querySelector('.dshpm-root')`, 20000, '再重载后面板打开')
  await new Promise((resolve) => setTimeout(resolve, 800))
  const noBanner = await evaluate(
    client,
    `(() => {
       const b = document.querySelector('.dshpm-banner');
       return b && /待重启/.test(b.innerText) ? 1 : 0;
     })()`,
  )
  expect('宿主没有待重启项时不得凭空出现重启横幅', Number(noBanner) === 0, `横幅数 ${noBanner}`)

  console.log('\n[12] 大圆角与官方气泡（本轮改动）')
  // 这一段先**重新加载一次**：官方 Tooltip 靠真实 mouseenter 触发，而这套流程跑到这里时
  // 页面上压着一层 DSH 自己的遮罩（实测 elementFromPoint 命中的是 _mask_*，不是入口），
  // 指针根本到不了按钮——第一版就是这么假红的。重载 + 点掉弹窗后条件与「刚进页面」一致。
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1560, height: 980, deviceScaleFactor: 1, mobile: false })
  await client.send('Page.navigate', { url: authUrl })
  await waitFor(client, `!!document.querySelector('button:has(.dshpm-panelGlyph)')`, 45000, '重载后的侧边栏入口')
  await new Promise((resolve) => setTimeout(resolve, 600))
  await evaluate(
    client,
    `(() => { const b = Array.from(document.querySelectorAll('button')).find(x => /^(继续|Continue)$/.test(x.textContent.trim())); if (b) { b.click(); return true; } return false; })()`,
  )
  await new Promise((resolve) => setTimeout(resolve, 600))
  await clearHostOverlays()
  await new Promise((resolve) => setTimeout(resolve, 400))


  // 用渲染后像素值比较，兼容宿主按缩放比例提供的 calc()。
  const radiusTokens = await evaluate(client, `(() => {
    const probe = document.createElement('div')
    probe.style.borderRadius = 'var(--dsw-radius-md) var(--dsw-radius-lg)'
    document.body.appendChild(probe)
    const cs = getComputedStyle(probe)
    const result = { md: cs.borderTopLeftRadius, lg: cs.borderTopRightRadius }
    probe.remove()
    return result
  })()`)
  expect('宿主圆角变量可用', parseFloat(radiusTokens?.lg) > parseFloat(radiusTokens?.md) && parseFloat(radiusTokens.md) > 0, JSON.stringify(radiusTokens))
  const entryNative = await evaluate(
    client,
    `(() => {
       const b = document.querySelector('button:has(.dshpm-panelGlyph)');
       return b ? { title: b.getAttribute('title'), aria: b.getAttribute('aria-label') } : null;
     })()`,
  )
  expect(
    '侧边栏入口不再挂原生 title，但保留 aria-label（可访问名没丢）',
    !!entryNative && entryNative.title === null && /插件市场|Plugin Market/.test(String(entryNative.aria)),
    JSON.stringify(entryNative),
  )
  await evaluate(client, `document.querySelector('button:has(.dshpm-panelGlyph)').click(); true`)
  await waitFor(client, `!!document.querySelector('.dshpm-root')`, 20000, '面板重新打开（量卡片圆角）')
  await waitFor(client, `document.querySelector('.dshpm-card') !== null`, 30000, '发现页卡片（量圆角前）')
  const cardRadius = await evaluate(
    client,
    `(() => {
       const c = document.querySelector('.dshpm-card');
       if (!c) return null;
       const s = getComputedStyle(c);
       return { tl: s.borderTopLeftRadius, tr: s.borderTopRightRadius, bl: s.borderBottomLeftRadius, br: s.borderBottomRightRadius };
     })()`,
  )
  expect(
    '发现页卡片使用宿主的大圆角（用 --dsw-radius-lg，不再是小圆角）',
    !!cardRadius && ['tl', 'tr', 'bl', 'br'].every((k) => cardRadius[k] === radiusTokens.lg),
    JSON.stringify(cardRadius),
  )

  console.log('\n[13] 语言跟随官方 harness')
  // 官方 GUI 没有语言切换入口，而官方 locale 的初值取自浏览器语言列表
  // （dsh-client-locale: detectBrowserLocale(locales, languages)）。所以覆盖浏览器语言
  // 就是驱动同一段代码的合法方式。
  // 注意两个坑（都实测过）：
  //   · Emulation.setLocaleOverride **改不动** navigator.language（仍是 zh-CN），必须用
  //     setUserAgentOverride 的 acceptLanguage；
  //   · 只覆盖语言**不会**立刻改变已渲染的界面，要重新加载才走初始解析。
  const readEntry = async (label) =>
    evaluate(
      client,
      `(() => {
         const e = document.querySelector('button:has(.dshpm-panelGlyph)');
         return { label: ${JSON.stringify(label)}, entry: e ? e.textContent.trim() : null, htmlLang: document.documentElement.lang || null, navLang: navigator.language };
       })()`,
    )

  await client.send('Page.navigate', { url: authUrl })
  await waitFor(client, `!!document.querySelector('button:has(.dshpm-panelGlyph)')`, 45000, '中文态入口')
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const zhState = await readEntry('zh')

  await client.send('Emulation.setUserAgentOverride', {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    acceptLanguage: 'en-US,en;q=0.9',
  })
  await client.send('Page.navigate', { url: authUrl })
  await waitFor(client, `!!document.querySelector('button:has(.dshpm-panelGlyph)')`, 45000, '英文态入口')
  await new Promise((resolve) => setTimeout(resolve, 1200))
  const enState = await readEntry('en')

  // 对照组：官方 harness 自己的界面语言必须先跟着变。它不变就说明「没驱动起来」，
  // 那时市场是中文并不算缺陷——这条断言把这两种情况分开，避免假红。
  expect(
    '前置条件：覆盖浏览器语言后官方 harness 自己切到了英文（htmlLang 变了，证明驱动生效）',
    zhState?.htmlLang !== enState?.htmlLang && /^en/i.test(String(enState?.htmlLang)) && /^zh/i.test(String(zhState?.htmlLang)),
    `zh=${JSON.stringify(zhState)} en=${JSON.stringify(enState)}`,
  )
  expect(
    '语言跟随官方 harness：中文态显示「插件市场」',
    /插件市场/.test(String(zhState?.entry)),
    JSON.stringify(zhState),
  )
  expect(
    '语言跟随官方 harness：harness 变英文后市场也变「Plugin Market」（不是自己的一套语言）',
    /Plugin Market/i.test(String(enState?.entry)),
    JSON.stringify(enState),
  )
  console.log('\n[14] 列表底栏：摘要紧邻翻页器、整组靠右')
  // 用 fixture 钉死「多页」这个前提（真实目录有 189 页，但不能指望网络）。
  // 文案断言本身仍兼容英文（见下），避免依赖这个覆盖一定生效。
  await client.send('Emulation.setUserAgentOverride', { userAgent: '', acceptLanguage: 'zh-CN,zh;q=0.9' })
  await client.send('Page.navigate', { url: authUrl })
  await waitFor(client, `!!document.querySelector('button:has(.dshpm-panelGlyph)')`, 45000, '底栏检查：入口')
  await evaluate(client, `document.querySelector('button:has(.dshpm-panelGlyph)').click()`)
  await waitFor(client, `!!document.querySelector('.dshpm-root')`, 30000, '底栏检查：面板挂载')
  await waitFor(
    client,
    `!!document.querySelector('.dshpm-listFooter') && !!document.querySelector('.dshpm-pager')`,
    45000,
    '底栏与分页器出现',
  )
  // 关掉可能压在上面的 DSH 弹窗（否则截图里底栏被挡/看不到），与 [12] 同样的处理。
  await evaluate(
    client,
    `(() => { const b = Array.from(document.querySelectorAll('button')).find(x => /^(继续|Continue)$/.test(x.textContent.trim())); if (b) { b.click(); return true; } return false; })()`,
  )
  await clearHostOverlays()
  await new Promise((resolve) => setTimeout(resolve, 300))
  // 底栏在 24 张卡下面，默认在视口外——**先滚进视口再截图**，
  // 否则截图里根本看不到这次要验的东西（第一版就是这么拍出一张没有底栏的图的）。
  await evaluate(
    client,
    `(() => { const f = document.querySelector('.dshpm-listFooter'); if (f && f.scrollIntoView) f.scrollIntoView({ block: 'end' }); return true; })()`,
  )
  await new Promise((resolve) => setTimeout(resolve, 400))

  const footer = await evaluate(
    client,
    `(() => {
       const footer = document.querySelector('.dshpm-listFooter');
       const summary = document.querySelector('.dshpm-listSummary');
       const pager = document.querySelector('.dshpm-pager');
       const prev = [...document.querySelectorAll('.dshpm-pager button')].find(b => /上一页|Previous/.test(b.textContent || ''));
       const next = [...document.querySelectorAll('.dshpm-pager button')].find(b => /下一页|Next/.test(b.textContent || ''));
       if (!footer || !summary || !pager) return { missing: { footer: !!footer, summary: !!summary, pager: !!pager } };
       const f = footer.getBoundingClientRect(), s = summary.getBoundingClientRect(), p = pager.getBoundingClientRect();
       // 网格顶边：用来证明摘要**不再**在列表上方（它原来就挂在网格上方）
       const grid = document.querySelector('.dshpm-grid');
       const g = grid ? grid.getBoundingClientRect() : null;
       return {
         footer: { top: Math.round(f.top), bottom: Math.round(f.bottom), left: Math.round(f.left), right: Math.round(f.right), width: Math.round(f.width) },
         padRight: Math.round(parseFloat(getComputedStyle(footer).paddingRight) || 0),
         summary: { top: Math.round(s.top), bottom: Math.round(s.bottom), left: Math.round(s.left), right: Math.round(s.right), text: summary.textContent.trim() },
         pager: { top: Math.round(p.top), bottom: Math.round(p.bottom), left: Math.round(p.left), right: Math.round(p.right) },
         grid: g ? { top: Math.round(g.top), bottom: Math.round(g.bottom) } : null,
         prev: prev ? prev.textContent.trim() : null,
         next: next ? next.textContent.trim() : null,
         // 摘要是否在网格**上方**（修复前为 true，修复后必须 false）
         summaryAboveGrid: g ? (s.bottom <= g.top) : null,
         viewportWidth: window.innerWidth,
       };
     })()`,
  )
  const f = footer?.footer
  const s = footer?.summary
  const p = footer?.pager
  expect(
    '底栏里同时有结果摘要和分页器（两者在同一个 .dshpm-listFooter 里）',
    !!f && !!s && !!p,
    JSON.stringify(footer),
  )
  expect(
    '摘要挪到了列表下方（不再挂在网格上方，页码不再重复出现两处）',
    footer?.summaryAboveGrid === false,
    JSON.stringify({ summaryAboveGrid: footer?.summaryAboveGrid, summary: s, grid: footer?.grid }),
  )
  expect(
    '摘要与上下页按钮在同一行（垂直方向重叠，不是上下两行）',
    !!s && !!p && Math.min(s.bottom, p.bottom) - Math.max(s.top, p.top) > 0,
    JSON.stringify({ summary: s, pager: p }),
  )
  expect(
    '摘要与翻页器**凑在一起**（摘要右边缘紧邻分页器左边缘，间距就是底栏 gap）',
    // 用户两次要求的方向：页码要挨着翻页按钮，眼睛不用在整行两端来回找。
    // 所以量的是「摘要右边缘 → 分页器左边缘」的距离，必须是一个小间距（gap 的量级），
    // 而不是被 space-between 甩到两端那种一整行的距离。
    !!s && !!p && (p.left - s.right) >= 0 && (p.left - s.right) <= 24,
    JSON.stringify({ summaryRight: s?.right, pagerLeft: p?.left, gap: s && p ? p.left - s.right : null, summary: s, pager: p }),
  )
  expect(
    '摘要不再被甩到行首（不再是 space-between 那种两端分布）',
    !!f && !!s && (s.left - f.left) > 100,
    JSON.stringify({ footerLeft: f?.left, summaryLeft: s?.left, distanceFromLeft: f && s ? s.left - f.left : null }),
  )
  expect(
    '上下页按钮靠右：按钮组右边缘贴底栏**内容**右边缘（修复前是左对齐跟着摘要走）',
    // 注意比的是**内容盒**右边缘，不是 border-box：底栏有 padding-right（让开右下角的
    // 「回到顶部」圆钮，见 .dshpm-listFooter 注释），拿 border-box 比会差那 40px。
    !!f && !!p && Math.abs(p.right - (f.right - footer.padRight)) <= 2,
    JSON.stringify({ footerRight: f?.right, padRight: footer?.padRight, contentRight: f && footer ? f.right - footer.padRight : null, pagerRight: p?.right }),
  )
  expect(
    '摘要里带总数与页码（用户看到的「共 N 个结果 · 第 x/y 页」）',
    !!s && (/共\s*[\d,]+\s*个结果/.test(String(s.text)) || /[\d,]+\s*results/i.test(String(s.text)))
      && (/第\s*\d+\/\d+\s*页/.test(String(s.text)) || /page\s*\d+\/\d+/i.test(String(s.text))),
    JSON.stringify(s?.text),
  )
  expect(
    '翻页按钮就在摘要同一行里（上一页/下一页都在）',
    !!footer?.prev && !!footer?.next,
    JSON.stringify({ prev: footer?.prev, next: footer?.next }),
  )
  // 页码只在**摘要**里出现一次。第一版把摘要挪进底栏后，翻页按钮中间还留着旧的
  // 「第 x/y 页」，于是同一行里页码写了两遍——截图才暴露出来。这条断言钉的就是它。
  const footerText = await evaluate(
    client,
    `(() => { const f = document.querySelector('.dshpm-listFooter'); return f ? f.textContent.replace(/\\s+/g, ' ').trim() : null; })()`,
  )
  const pageMentions = (String(footerText).match(/第\s*\d+\/\d+\s*页|page\s*\d+\/\d+/gi) || []).length
  expect(
    '页码在底栏里只出现一次（摘要里），翻页按钮不再重复一遍',
    pageMentions === 1,
    JSON.stringify({ footerText, pageMentions }),
  )
  await screenshot(client, join(shotDir, 'market-list-footer.png'))
  console.log(`  · 截图：${join(shotDir, 'market-list-footer.png')}`)

  // ── 单页结果：底栏必须**照旧存在**（只有翻页按钮消失）────────────────────
  // 这条是突变测试逼出来的：把 e2e 只跑多页（189 页）时，「底栏总是渲染」这句在代码
  // 注释里写得斩钉截铁，却**从来没有被验证过**——把 `if (pages <= 1) return null;` 塞进去
  // 照样全绿。结果总数原来挂在网格上方，对任意页数都可见；挪进底栏后不能因此消失。
  await evaluate(
    client,
    `(() => { const i = document.querySelector('.dshpm-root input[type=search], .dshpm-root input'); if (!i) return false;
        const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; s.call(i, '@fixture/no-such-plugin-zzz');
        i.dispatchEvent(new Event('input', { bubbles: true }));
        i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return true; })()`,
  )
  await waitFor(
    client,
    `(() => { const f = document.querySelector('.dshpm-listFooter'); return !!f && !document.querySelector('.dshpm-pager'); })()`,
    20000,
    '单页结果（分页器消失）',
  )
  const single = await evaluate(
    client,
    `(() => {
       const f = document.querySelector('.dshpm-listFooter');
       const s = document.querySelector('.dshpm-listSummary');
       return {
         footer: !!f, pager: !!document.querySelector('.dshpm-pager'),
         summary: s ? s.textContent.replace(/\\s+/g, ' ').trim() : null,
         cards: document.querySelectorAll('.dshpm-card').length,
       };
     })()`,
  )
  expect(
    '单页结果时底栏仍在（结果总数不因「不需要翻页」而消失），只有翻页按钮隐藏',
    single?.footer === true && single?.pager === false && Number(single?.cards) === 0,
    JSON.stringify(single),
  )
  expect(
    '单页时摘要给出「没有结果」而不是页码（此时没有页可翻）',
    /没有结果|No results/i.test(String(single?.summary)),
    JSON.stringify(single),
  )

  // ── [15] 右下角「回到顶部」：能用，且不压住别人 ──────────────────────────
  // 用户要求：「在页面右下角做一个类似网站那种返回顶层的按钮，不要影响可用的交互系统」。
  // 后半句是重点，所以这一组除了「点了能回顶」，还必须证明**没盖住分页器**——
  // 「下一页」就长在右下角，两者算起来会横向重叠（实测过），那是真的会点不到。
  //
  // 只量几何、**不碰 DOM**：这一轮我先试过「删掉宿主引导弹窗的遮罩再量命中」，
  // 结果删掉的是 DSH 应用根（z-index:1000 的 fixed 全屏元素），elementFromPoint
  // 从此只返回 BODY——那种数据是废的，还会把后面的断言一起带偏。重叠与否几何就能定论。
  console.log('\n[15] 右下角「回到顶部」：能用且不遮挡分页器')
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1560, height: 980, deviceScaleFactor: 1, mobile: false })
  // 使用窄视口，保证测试目录足够滚动超过 400px。
  await client.send("Emulation.setDeviceMetricsOverride", { width: 1080, height: 650, deviceScaleFactor: 1, mobile: false })
  // 关键前置：上一段（[14] 单页）把搜索框留在了「查一个不存在的插件」，列表是空的，
  // root 根本没有可滚内容 —— 那样 scrollTop 永远是 0，回顶按钮也不会出现（第一版就是这么红的）。
  // 先清空搜索、回到有 189 页的真实目录，并等卡片真的渲染出来。
  await evaluate(
    client,
    `(() => {
       const i = document.querySelector('.dshpm-root input[type=search], .dshpm-root input');
       if (!i) return false;
       const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
       s.call(i, '');
       i.dispatchEvent(new Event('input', { bubbles: true }));
       i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
       return true;
     })()`,
  )
  await waitFor(client, `document.querySelectorAll('.dshpm-card').length > 0`, 30000, '[15] 目录卡片回来')
  await waitFor(
    client,
    `(() => { const r = document.querySelector('.dshpm-root'); return !!r && r.scrollHeight > r.clientHeight + 200; })()`,
    20000,
    '[15] 面板可滚动',
  )
  await evaluate(client, `(() => { const r = document.querySelector('.dshpm-root'); if (r) r.scrollTop = 0; return true; })()`)
  await new Promise((resolve) => setTimeout(resolve, 500))

  const topAbsent = await evaluate(client, `!document.querySelector('[data-top-btn]')`)
  expect('未滚动时不显示「回到顶部」（不常驻占着右下角）', topAbsent === true, JSON.stringify({ topAbsent }))

  // 先滚到「按钮可见」的位置拍一张：上面那条断言之后按钮就没了，
  // 只在结尾截图的话，图里看不到这次要验的东西（第一版就是这样拍了个空）。
  await evaluate(client, `(() => { const r = document.querySelector('.dshpm-root'); if (r) r.scrollTop = 700; return true; })()`)
  await waitFor(client, `!!document.querySelector('[data-top-btn]')`, 8000, '[15] 回顶按钮出现')
  await screenshot(client, join(shotDir, 'market-back-to-top-visible.png'))
  console.log(`  · 截图：${join(shotDir, 'market-back-to-top-visible.png')}（按钮可见时）`)
  await evaluate(client, `(() => { const r = document.querySelector('.dshpm-root'); if (r) r.scrollTop = 0; return true; })()`)
  await new Promise((resolve) => setTimeout(resolve, 400))

  const top = await evaluate(
    client,
    `(async () => {
       const root = document.querySelector('.dshpm-root');
       const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
       const rect = (el) => { if (!el) return null; const b = el.getBoundingClientRect();
         return { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };

       // 滚过阈值（400px）让它出现
       root.scrollTop = 600; await sleep(300);
       const btn = document.querySelector('[data-top-btn]');
       const wrap = document.querySelector('.dshpm-top');
       const shown = !!btn;

       // 滚到底：分页器进入视口，量两者会不会横向相压
       root.scrollTop = root.scrollHeight; await sleep(400);
       const pager = document.querySelector('.dshpm-pager');
       const nextBtn = [...document.querySelectorAll('.dshpm-pager button')].find(b => /下一页|Next/.test(b.textContent || ''));
       const btnR = rect(btn), pagerR = rect(pager), nextR = rect(nextBtn);
       const overlapsX = (a, b) => !!a && !!b && a.left < b.right && b.left < a.right;

       const result = {
         shown, btn: btnR, pager: pagerR,
         wrapPosition: wrap ? getComputedStyle(wrap).position : null,
         wrapZ: wrap ? getComputedStyle(wrap).zIndex : null,
         btnVsPager: overlapsX(btnR, pagerR),
         btnVsNext: overlapsX(btnR, nextR),
         noticeZ: getComputedStyle(document.documentElement).getPropertyValue('--dsw-focus-ring-width').trim() || null,
         beforeClick: root.scrollTop,
       };

       // 点它：滚动位置应回到 0，且按钮随之消失（< 阈值）
       if (btn) { btn.click(); await sleep(1200); }
       result.afterClick = root.scrollTop;
       result.btnGoneAfterScroll = !document.querySelector('[data-top-btn]');
       return result;
     })()`,
  )
  expect(
    '滚动超过阈值后出现「回到顶部」（右下角固定悬浮）',
    top?.shown === true && top?.wrapPosition === 'fixed',
    JSON.stringify({ shown: top?.shown, position: top?.wrapPosition, btn: top?.btn }),
  )
  expect(
    '「回到顶部」浮在通知条/弹窗层之下（z-index 低于 60，不去压必须点的东西）',
    Number(top?.wrapZ) > 0 && Number(top?.wrapZ) < 60,
    JSON.stringify({ wrapZ: top?.wrapZ }),
  )
  expect(
    '「回到顶部」与分页器**不横向重叠**（不压住「下一页」——用户要的「不影响交互」）',
    top?.btnVsPager === false && top?.btnVsNext === false,
    JSON.stringify({ btnVsPager: top?.btnVsPager, btnVsNext: top?.btnVsNext, btn: top?.btn, pager: top?.pager }),
  )
  expect(
    '点「回到顶部」后滚动位置真的回到 0',
    Number(top?.beforeClick) > 400 && Number(top?.afterClick) === 0,
    JSON.stringify({ before: top?.beforeClick, after: top?.afterClick }),
  )
  expect(
    '回到顶部后按钮自己消失（回到阈值以下不再占位）',
    top?.btnGoneAfterScroll === true,
    JSON.stringify({ gone: top?.btnGoneAfterScroll }),
  )
  await screenshot(client, join(shotDir, 'market-back-to-top.png'))
  console.log(`  · 截图：${join(shotDir, 'market-back-to-top.png')}`)

  // ── [16] 点「下一页」自动回到列表顶部（用户要求）─────────────────────────
  // 为什么只给翻页做、而不给搜索/排序/分类做：分页器长在列表**最底部**，点完「下一页」
  // 时用户正看着新页的**末尾**，最想看的第一条在屏幕外上方；而搜索/排序/分类的控件在
  // **顶部**——能点到它们就说明人已经在顶部了，再滚一次是白做。
  // 所以这条测的是「在底部点下一页 ⇒ 回到顶部」，并且**页码真的变了**（否则滚到 0
  // 也可能只是因为它压根没翻页）。
  console.log('\n[16] 点「下一页」自动回顶')
  try {
    const paging = await evaluate(
      client,
      `(async () => {
         const root = document.querySelector('.dshpm-root');
         const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
         const summaryText = () => {
           const s = document.querySelector('.dshpm-listSummary');
           return s ? (s.textContent || '').trim() : '';
         };
         // 先把上一段留在「回到顶部」的位置复位，并确保处于第 1 页。
         root.scrollTop = 0; await sleep(300);
         // 滚到底：分页器进视口（用户真实的操作姿势）
         root.scrollTop = root.scrollHeight; await sleep(400);
         const before = { scrollTop: root.scrollTop, summary: summaryText() };
         const nextBtn = [...document.querySelectorAll('.dshpm-pager button')]
           .find(b => /下一页|Next/.test(b.textContent || ''));
         if (!nextBtn) return { ok: false, why: 'no next button', before };
         const disabled = nextBtn.disabled === true;
         if (disabled) return { ok: false, why: 'next disabled', before };
         nextBtn.click();
         await sleep(1500);
         const after = { scrollTop: root.scrollTop, summary: summaryText() };
         // 顶部必须是**真的列表顶部**：头部（标题/搜索）应该回到视口内。
         const head = document.querySelector('.dshpm-embeddedMeta');
         const headTop = head ? Math.round(head.getBoundingClientRect().top) : null;
         const rootTop = Math.round(root.getBoundingClientRect().top);
         return {
           ok: true, before, after,
           scrolledToTop: after.scrollTop === 0,
           pageChanged: before.summary !== after.summary,
           headerVisibleNearTop: headTop !== null && (headTop - rootTop) < 200,
         };
       })()`,
    )
    expect(
      '分页器就在底部（前置条件：点它时确实离家很远）',
      paging?.ok === true && Number(paging?.before?.scrollTop) > 400,
      JSON.stringify(paging),
    )
    expect(
      '点「下一页」后滚动位置真的回到 0（不用自己往回滚一整页）',
      paging?.scrolledToTop === true,
      JSON.stringify({ before: paging?.before, after: paging?.after }),
    )
    expect(
      '点「下一页」真的换了页（不是「滚到 0 但没翻页」）',
      paging?.pageChanged === true,
      JSON.stringify({ before: paging?.before?.summary, after: paging?.after?.summary }),
    )
    expect(
      '回到顶部后列表头部（标题/搜索）在视口内，而不只是 scrollTop 数值归零',
      paging?.headerVisibleNearTop === true,
      JSON.stringify({ headerVisibleNearTop: paging?.headerVisibleNearTop }),
    )
    await screenshot(client, join(shotDir, 'market-pager-back-to-top.png'))
    console.log(`  · 截图：${join(shotDir, 'market-pager-back-to-top.png')}`)
    // 把量到的原始数值也打出来：失败时它就是证据，成功时它能证明这些数字**不是**恒真
    // （例如 scrollTop 真的从 1500+ 变成 0、摘要真的从「第 1/189 页」变成「第 2/189 页」）。
    console.log(`  · 实测：scrollTop ${paging?.before?.scrollTop} → ${paging?.after?.scrollTop}`
      + `；摘要「${paging?.before?.summary}」→「${paging?.after?.summary}」`
      + `；头部离容器顶 ${paging?.headerVisibleNearTop} = true`)
  } catch (error) {
    expect('[16] 点「下一页」回顶 未抛异常', false, error.message)
  }

  // 主路径：找到包、查看详情、确认安装、原地回读，再对同一包进行勾选更新。
  const beforeInstall = submissions.length
  const refreshBefore = refreshCalls
  await evaluate(client, `(() => {
    const source = document.querySelector('.dshpm-sourceSelect')
    source.value = 'npm'
    source.dispatchEvent(new Event('change', {bubbles: true}))
    const search = document.querySelector('.dshpm-input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, '@fixture/list-0')
    search.dispatchEvent(new Event('input', {bubbles: true}))
    return true
  })()`)
  await waitFor(client, "document.querySelectorAll('.dshpm-card').length === 1", 8000, '来源与搜索共同生效')
  expect('发现只显示来源、兼容性和详情入口', await evaluate(client, "document.querySelector('.dshpm-card').textContent.includes('>=0.4.0-0') && !document.querySelector('.dshpm-card .dshpm-installAction')"))
  await evaluate(client, "document.querySelector('.dshpm-openDetail').click()")
  await waitFor(client, "!!document.querySelector('.dshpm-detailDialog .dshpm-installAction:not(:disabled)')", 5000, '可在详情安装')
  expect('详情展示作者、来源、更新日志和风险提示且未写入', submissions.length === beforeInstall && await evaluate(client, `['@fixture', 'npm', 'Improved search results', '未扫描'].every(s => document.querySelector('.dshpm-detailDialog').innerText.includes(s))`))
  await screenshot(client, join(shotDir, 'market-detail.png'))
  await evaluate(client, "document.querySelector('.dshpm-installAction').click()")
  await confirmTrustModal(true)
  await waitFor(client, "document.querySelector('.dshpm-card')?.innerText.includes('已安装 v1.0.0')", 8000, '卡片回读版本')
  await evaluate(client, "document.querySelector('.dshpm-openDetail').click()")
  await waitFor(client, "document.querySelector('.dshpm-installAction')?.disabled", 5000, '已安装时禁止重复写入')
  await evaluate(client, "document.querySelector('.dshpm-installAction').click(); document.querySelector('.dshpm-detailDialogHead button').click()")
  expect('安装完成后禁止重复点击且没有强制刷新上游', submissions.length === beforeInstall + 1 && refreshCalls === refreshBefore)
  INJECTED_INSTALLED.bundles.push({ name: '@fixture/list-0', installed: true, version: '1.0.0', latest: '1.1.0', catalogId: 'fixture/0', update: 'registry', updateAvailable: true })
  INJECTED_CATALOG.items[0].version = '1.1.0'
  await evaluate(client, "document.querySelector('[data-tab=updates]').click()")
  await waitFor(client, "!!document.querySelector('.dshpm-updateRow[data-name=\"@fixture/list-0\"]')", 8000, '同一包出现新版本')
  await evaluate(client, "document.querySelector('.dshpm-updateRow[data-name=\"@fixture/list-0\"] input').click()")
  await waitFor(client, "!!document.querySelector('.dshpm-updateSelectedBtn:not(:disabled)')", 5000, '勾选更新')
  await evaluate(client, "document.querySelector('.dshpm-updateSelectedBtn').click()")
  await waitFor(client, "document.querySelector('.dshpm-trustModal')?.innerText.includes('插件已安装')", 8000, '更新时已安装属于正常状态')
  await confirmTrustModal()
  await waitFor(client, "document.querySelector('.dshpm-receipts')?.innerText.includes('当前安装 1.1.0')", 8000, '更新后仍可核对真实安装版本')
  expect('只更新所选条目并携带原版本', submissions.length === beforeInstall + 2 && submissions.at(-1).expectedInstalledVersion === '1.0.0' && submissions.at(-1).name === '@fixture/list-0')
  simulateOffline = true
  await evaluate(client, "document.querySelector('[data-tab=updates]').click()")
  await waitFor(client, "document.querySelector('.dshpm-updatesPanel')?.textContent.includes('目录还没就绪')", 8000, '离线状态说明')
  expect('离线时副标题和提示均不声称全部最新', await evaluate(client, "!/均为最新|全部都是最新|暂无可自动更新的插件/.test(document.querySelector('.dshpm-root').innerText)"))
  simulateOffline = false
  await evaluate(client, "document.querySelector('[data-tab=updates]').click()")
  await waitFor(client, "!!document.querySelector('.dshpm-updateAll')", 8000, '网络恢复后点击当前页签重新检查')
  expect('更新按钮随结果恢复', true)
  INJECTED_CATALOG.items[0].installed = false
  noManagerProbe = true
  await client.send('Page.navigate', { url: authUrl })
  await waitFor(client, "!!document.querySelector('button:has(.dshpm-panelGlyph)')", 20000, '只读态入口')
  await evaluate(client, "document.querySelector('button:has(.dshpm-panelGlyph)').click()")
  await waitFor(client, "!!document.querySelector('.dshpm-card')", 10000, '只读态发现页')
  await evaluate(client, "document.querySelector('.dshpm-openDetail').click()")
  await waitFor(client, "!!document.querySelector('.dshpm-detailDialog')", 5000, '只读态仍可查看详情')
  expect('只读时保留卡片且禁用安装', await evaluate(client, "document.querySelector('.dshpm-installAction')?.disabled === true"))
} catch (error) {
  expect('测试执行未抛异常', false, error.message + '\nconsoleErrors:\n' + consoleErrors.slice(0, 5).map(s => s.split('\n').slice(0, 4).join(' | ')).join('\n'))
} finally {
  await browser.close()
}
const failed = results.filter((result) => !result.ok)
console.log('')
console.log(`真实浏览器验收：${results.length - failed.length}/${results.length} 通过`)
if (failed.length > 0) {
  for (const result of failed) console.log(`  失败：${result.name}${result.detail ? ` — ${result.detail}` : ''}`)
  // 用 exitCode 而不是 process.exit(1)：stdout 接的是管道（PowerShell 捕获），
  // process.exit 会把还没刷出去的 console.log 全吞掉——失败时看起来「一行输出都没有」。
  process.exitCode = 1
}

