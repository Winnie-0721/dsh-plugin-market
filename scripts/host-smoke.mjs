/**
 * 宿主冒烟测试（MARKET-CI-01 / MARKET-PACK-01 / MARKET-SAFE-01）：
 * 1. 默认用真实 `npm pack` 打出的 tgz 安装到全新临时 profile（不再是源码 link: 安装）；
 * 2. 用 Node >=24.22.3 直接执行宿主 bin.js 启动真实 DSH，避免 .cmd 包装与 SMOKE_NODE_EXE 混用；
 * 3. 校验 /plugin-market/status、客户端模块图包含 dsh-market-ui、stderr 无组件激活失败；
 * 4. 校验未携带凭据（非认证请求）访问 /plugin-market/* 被拒绝（401/403）；
 * 5. 升级到更高补丁版本的第二个真实 tgz 并重启，验证版本与两组件仍在；
 * 6. 单独关闭 UI 组件行后重启：市场 UI 入口消失，但后端设置客户端模块与 /status 仍可用；
 *    再恢复 UI 行并重启验证复原。
 *
 * 用法：
 *   node scripts/host-smoke.mjs [--dsh <path-to-bin.js或dsh.cmd>] [--tgz <已打好的tgz路径>]
 * 不碰用户的真实 ~/.dsh：DSH_HOME 指向系统临时目录下的独立目录，结束后关闭并删除。
 */

import { spawn, execFileSync } from 'node:child_process'
import { get as httpGet } from 'node:http'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname, basename } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const PKG_DIR = join(ROOT, 'plugin-market')
const pkgManifest = JSON.parse(readFileSync(join(PKG_DIR, 'package.json'), 'utf8'))
const expectedVersion = pkgManifest.version

function argOf(flag) {
  const idx = process.argv.indexOf(flag)
  return idx >= 0 ? process.argv[idx + 1] : ''
}

// Node 版本自检：官方 DSH 0.4.1-alpha.1 要求 ^24.22.3 || >=26.13.1
const [nodeMajor, nodeMinor, nodePatch] = process.versions.node.split('.').map(Number)
const nodeOk = nodeMajor >= 26 || (nodeMajor === 24 && (nodeMinor > 22 || (nodeMinor === 22 && nodePatch >= 3)))
if (!nodeOk) {
  throw new Error(`host-smoke 要求 Node ^24.22.3 || >=26.13.1，当前 v${process.versions.node}。请使用 Node 24.22.3+ 运行本脚本。`)
}

function resolveDshEntry() {
  const custom = argOf('--dsh') || process.env.DSH_BIN_JS || ''
  if (custom) {
    if (/\.(mjs|cjs|js)$/i.test(custom)) return resolve(custom)
    // dsh.cmd / bin 包装脚本：找同级的 node_modules/@deepseek-ai/dsh/lib/bin.js
    const dir = dirname(resolve(custom))
    for (const cand of [
      join(dir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'),
      join(dir, '..', '@deepseek-ai', 'dsh', 'lib', 'bin.js'),
      join(dir, '..', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
    ]) { if (existsSync(cand)) return resolve(cand) }
    throw new Error(`无法从 --dsh ${custom} 定位 @deepseek-ai/dsh/lib/bin.js，请直接传 bin.js 路径`)
  }
  // 优先全局 npm root -g（CI 用 npm install -g 安装）
  const globalRoot = execFileSync(process.execPath, ['-p', 'process.env.npm_config_prefix || ""'], { encoding: 'utf8' }).trim()
  const candidates = []
  try {
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm'
    const root = execFileSync(npmBin, ['root', '-g'], { encoding: 'utf8', shell: process.platform === 'win32' }).trim()
    candidates.push(join(root, '@deepseek-ai', 'dsh', 'lib', 'bin.js'))
  } catch {}
  void globalRoot
  // PATH 上的全局 dsh / dsh.cmd 同级或相邻 node_modules
  for (const dir of String(process.env.PATH || '').split(process.platform === 'win32' ? ';' : ':')) {
    if (!dir) continue
    candidates.push(
      join(dir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'),
      join(dir, '..', '@deepseek-ai', 'dsh', 'lib', 'bin.js'),
      join(dir, '..', 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
    )
  }
  // 脚本同级仓库临时依赖回退
  candidates.push(join(ROOT, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'))
  for (const c of candidates) if (existsSync(c)) return resolve(c)
  throw new Error('找不到全局安装的 @deepseek-ai/dsh/lib/bin.js；请先 npm install -g @deepseek-ai/dsh 或用 --dsh 指定 bin.js')
}

try { execFileSync('pnpm', ['--version'], { stdio: 'pipe', shell: process.platform === 'win32' }) } catch { throw new Error('PATH 上未找到 pnpm（dsh plugin 命令依赖 pnpm）。CI 请先运行 pnpm/action-setup，本机请先安装 pnpm。') }
const dshJs = resolveDshEntry()
const home = mkdtempSync(join(tmpdir(), 'dshpm-smoke-'))
const workDir = mkdtempSync(join(tmpdir(), 'dshpm-pack-'))
const profileName = 'market-smoke'
const profileDir = join(home, 'profiles', profileName)

function runNode(args, timeoutMs = 240000, cwd = ROOT) {
  return execFileSync(process.execPath, args, {
    env: { ...process.env, DSH_HOME: home },
    cwd, encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe']
  })
}

function runDsh(args, timeoutMs = 240000) {
  return runNode([dshJs, ...args], timeoutMs)
}

async function getFreePort() {
  const net = await import('node:net')
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', () => srv.listen(20000 + Math.floor(Math.random() * 40000), '127.0.0.1'))
    srv.listen(20000 + Math.floor(Math.random() * 40000), '127.0.0.1', () => { const port = srv.address().port; srv.close(() => resolve(port)) })
  })
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }

function packVersionedTgz(versionOverride) {
  // 把 plugin-market 复制到独立目录打包（不改工作区版本、不触发本机预存 node_modules 干扰）
  const stageRoot = join(workDir, versionOverride ? `stage-${versionOverride}` : 'stage-current')
  mkdirSync(stageRoot, { recursive: true })
  runNode(['-e', `
    const fs = require('node:fs'), path = require('node:path')
    const src = ${JSON.stringify(PKG_DIR)}, dst = ${JSON.stringify(stageRoot)}
    const copyDir = (s, d) => { fs.mkdirSync(d, { recursive: true }); for (const e of fs.readdirSync(s, { withFileTypes: true })) { if (e.name === 'node_modules') continue; const sp = path.join(s, e.name), dp = path.join(d, e.name); if (e.isDirectory()) copyDir(sp, dp); else fs.copyFileSync(sp, dp) } }
    copyDir(src, dst)
  `])
  if (versionOverride) {
    const pkgJsonPath = join(stageRoot, 'package.json')
    const p = JSON.parse(readFileSync(pkgJsonPath, 'utf8'))
    p.version = versionOverride
    p.dependencies['dsh-market-ui'] = versionOverride
    writeFileSync(pkgJsonPath, JSON.stringify(p, null, 2) + '\n')
    const uiPkgPath = join(stageRoot, 'ui-market', 'package.json')
    const u = JSON.parse(readFileSync(uiPkgPath, 'utf8'))
    u.version = versionOverride
    writeFileSync(uiPkgPath, JSON.stringify(u, null, 2) + '\n')
  }
  // 用系统 npm pack（确保 npm 与 pnpm pack 行为一致且走 prepack 脚本）
  const nodeDir = dirname(process.execPath)
  const npmCliCandidates = [
    process.env.npm_execpath,
    join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
  ].filter(Boolean)
  const npmCli = npmCliCandidates.find((p) => existsSync(p) && p.endsWith('.js'))
  if (!npmCli) throw new Error('找不到 npm-cli.js，无法执行 npm pack')
  runNode([npmCli, 'pack', '--pack-destination', workDir], 120000, stageRoot)
  return join(workDir, `deepseek-harness-market-${versionOverride || expectedVersion}.tgz`)
}

let child = null
let hostLog = ''
async function stopHost() {
  if (child && child.pid) {
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      else child.kill('SIGKILL')
    } catch {}
  }
  child = null
  await sleep(800)
}

async function bootAndCheck(label, expectUi, expectedVer) {
  const port = await getFreePort()
  hostLog = ''
  child = spawn(process.execPath, [dshJs, '--profile', profileName, '--port', String(port), '--no-open'], {
    env: { ...process.env, DSH_HOME: home }, cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  })
  child.stdout.on('data', (d) => { hostLog += d.toString('utf8') })
  child.stderr.on('data', (d) => { hostLog += d.toString('utf8') })
  child.on('exit', (code, signal) => { hostLog += `\n[child exited code=${code} signal=${signal}]\n` })
  const base = `http://127.0.0.1:${port}`
  const origin = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 120000
  let cookie = ''
  let token = ''
  let lastExchangeStatus = 0
  // 用原生 node:http 每次独立连接（Connection: close，不设短超时 abort），
  // 避免 fetch keep-alive 连接池在重试时复用已半关闭 socket，触发服务端 req.socket.destroyed 放弃写 cookie。
  const exchangeTokenForCookie = (tokenUrl) => new Promise((resolve) => {
    const u = new URL(tokenUrl)
    const req = httpGet({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: 'GET', headers: { connection: 'close' } }, (res) => {
      res.resume()
      res.on('end', () => {
        const setCookies = typeof res.headers['set-cookie'] !== 'undefined' ? (Array.isArray(res.headers['set-cookie']) ? res.headers['set-cookie'] : [res.headers['set-cookie']]) : []
        resolve({ status: res.statusCode, cookies: setCookies.map((c) => c.split(';')[0]).join('; ') })
      })
    })
    req.on('error', () => resolve({ status: 0, cookies: '' }))
    req.setTimeout(15000, () => { req.destroy(); resolve({ status: 0, cookies: '' }) })
    req.end()
  })
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`${label}：宿主进程提前退出 exitCode=${child.exitCode} signal=${child.signalCode}\n` + hostLog.slice(-2000))
    }
    // 只对本市场自身两行组件（plugin-market-backend / plugin-market-ui / 对应包名）的激活失败判死，
    // 不把宿主内置行在无模型会话下的 pending 告警误判成市场组件失败。
    if (/plugin-market-(backend|ui)[^\n]*(did not activate|failed to import|ModuleNotFoundError)|\(dsh-market-ui\):\s*failed|\(deepseek-harness-market\):\s*failed|Cannot find package ['\"](dsh-market-ui|deepseek-harness-market)['\"]/.test(hostLog)) {
      throw new Error(`${label}：宿主日志出现组件未激活/模块缺失：\n` + hostLog.slice(-2000))
    }
    const m = hostLog.match(/https?:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9._~+/=-]+/)
    if (m) {
      const u = new URL(m[0])
      token = u.searchParams.get('token') || ''
      const ex = await exchangeTokenForCookie(u.toString())
      if (ex.cookies && ex.status === 303) { cookie = ex.cookies; break }
      lastExchangeStatus = ex.status

    }
    await sleep(1500)
  }
  if (!cookie) throw new Error(`${label}：120s 内未完成 token 换 cookie（lastExchangeStatus=${lastExchangeStatus}）：\n` + hostLog.slice(-2000))
  const headers = { origin, cookie, authorization: 'Bearer ' + token }

  let statusJson = null
  let lastStatus = ''
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${base}/plugin-market/status`, { headers })
      if (res.ok) { statusJson = await res.json(); break }
      lastStatus = res.status + ' ' + (await res.text()).slice(0, 200)
    } catch {}
    await sleep(500)
  }
  if (!statusJson || statusJson.ok !== true) throw new Error(`${label}：/plugin-market/status 未就绪 last=${lastStatus}\nLOG TAIL:\n` + hostLog.slice(-2500))
  if (statusJson.plugin?.version !== expectedVer) {
    throw new Error(`${label}：期望版本 ${expectedVer}，实际 ${statusJson.plugin?.version}`)
  }

  // 客户端模块图检查：首页注入的 boot graph 决定浏览器能否加载两行各自的 ./client
  const idxRes = await fetch(`${base}/`, { headers })
  const idxHtml = await idxRes.text()
  const hasUiClient = idxHtml.includes('dsh-market-ui/client') || idxHtml.includes('"dsh-market-ui"')
  const hasMainClient = idxHtml.includes('deepseek-harness-market/client') || idxHtml.includes('"deepseek-harness-market"')
  if (hasUiClient !== expectUi) {
    throw new Error(`${label}：客户端模块图中 dsh-market-ui 存在性=${hasUiClient}，期望 ${expectUi}`)
  }
  if (!hasMainClient) throw new Error(`${label}：主包设置客户端模块 deepseek-harness-market 不在客户端模块图中`)
  if (hasUiClient) {
    // 从首页 boot graph 中找到 dsh-market-ui 的真实 bundle URL 并验证返回的是本包客户端代码
    const uiEntryMatch = idxHtml.match(/\{"id":"dsh-market-ui","url":"([^"]+)"/)
    const uiUrl = uiEntryMatch ? new URL(uiEntryMatch[1].replace(/&amp;/g, '&'), base + '/').href : `${base}/plugins/dsh-market-ui/client.js`
    const uiBundle = await fetch(uiUrl, { headers })
    const uiCode = await uiBundle.text()
    if (!uiBundle.ok || (!uiCode.includes("id:'dsh-market-ui'") && !uiCode.includes('id:"dsh-market-ui"') && !uiCode.includes('id: "dsh-market-ui"') && !uiCode.includes('dsh-market-ui'))) {
      throw new Error(`${label}：dsh-market-ui 客户端 bundle 未正确返回（URL ${uiUrl} HTTP ${uiBundle.status}）`)
    }
    // 确认它是我们自己的包（含市场路由前缀标识），而不是 npm 上第三方同名 0.2.7 包
    if (!uiCode.includes('/plugin-market')) {
      throw new Error(`${label}：加载到的 dsh-market-ui 客户端代码不含 /plugin-market 前缀，疑似第三方同名包！`)
    }
  }
  // 未认证请求（模拟未登录访客）访问市场接口必须被宿主准入拒绝（401/403）
  const unauth = await fetch(`${base}/plugin-market/status`, { headers: { origin } })
  if (unauth.status !== 401 && unauth.status !== 403) {
    throw new Error(`${label}：未认证访问 /plugin-market/status 应返回 401/403，实际 ${unauth.status}`)
  }

  console.log(`[smoke] ${label} 通过：版本 ${expectedVer}，UI 模块=${hasUiClient}，设置模块已加载，未认证拒绝 HTTP ${unauth.status}`)
  await stopHost()
}

try {
  console.log(`[smoke] DSH entry: ${dshJs} (node ${process.version})`)
  const tgz1 = argOf('--tgz') || packVersionedTgz(null)
  console.log(`[smoke] 真实 tgz 安装包：${tgz1} (${(await import('node:fs')).statSync(tgz1).size} bytes)`)

  // 初始化干净 profile（先 --dump-config 触发 --from-default-profile 初始化，再装 tgz）
  try {
    runDsh(['--profile', profileName, '--from-default-profile', 'web', '--dump-config'])
  } catch (e) {
    console.log('[smoke] 默认 web 模板初始化失败，回退直接初始化：' + String(e.message).slice(0, 300))
  }
  if (!existsSync(join(profileDir, 'package.json'))) {
    mkdirSync(profileDir, { recursive: true })
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify({ name: 'dsh-profile-market-smoke', private: true, dependencies: {} }, null, 2))
  }
  console.log(runDsh(['plugin', '--profile', profileName, 'add', tgz1]).slice(-800))

  await bootAndCheck('1. 安装 tgz 首次启动', true, expectedVersion)

  // 2. 升级到第二个补丁版本的真实 tgz 并重启验证
  const m = expectedVersion.match(/^(\d+)\.(\d+)\.(\d+)$/)
  const nextVersion = m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : `${expectedVersion}-smoke.1`
  const tgz2 = argOf('--upgrade-tgz') || packVersionedTgz(nextVersion)
  console.log(`[smoke] 升级到更高补丁版本 tgz：${tgz2}`)
  runDsh(['plugin', '--profile', profileName, 'add', tgz2])
  await bootAndCheck('2. 升级 tgz 并重启', true, nextVersion)

  // 3. 关闭市场 UI 行后重启：后端与设置模块保留，市场 UI 客户端消失
  const patchPath = join(profileDir, 'cordis.patch.yml')
  const originalPatch = readFileSync(patchPath, 'utf8')
  // 将 patch 列表中的空序列 [] 替换为一条禁用项，或向块序列追加一行，保证合法 YAML。
  const disabledLine = '- id: plugin-market-ui\n  disabled: true'
  const disabledPatch = /(^|\n)\[\](\s|$)/.test(originalPatch)
    ? originalPatch.replace(/(^|\n)\[\](\s|$)/, '$1' + disabledLine + '\n$2')
    : (originalPatch.trimEnd().endsWith('\n') ? originalPatch : originalPatch + '\n') + disabledLine + '\n'
  writeFileSync(patchPath, disabledPatch, 'utf8')
  await bootAndCheck('3. 关闭「插件市场ui界面」组件后重启', false, nextVersion)
  writeFileSync(patchPath, originalPatch, 'utf8')
  await bootAndCheck('4. 重新开启「插件市场ui界面」组件后重启', true, nextVersion)

  console.log('[smoke] 全部真实 tgz / 升级 / 独立启停 / 重启门禁通过')
} finally {
  await stopHost()
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(workDir, { recursive: true, force: true }) } catch {}
}
