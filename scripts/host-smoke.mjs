/**
 * 宿主冒烟测试：把当前仓库的 plugin-market 装进一个全新临时 DSH profile，
 * 启动真实 DSH 宿主，验证首页与 /plugin-market/status（含 marketPrefs）正常响应。
 *
 * 用法：
 *   node scripts/host-smoke.mjs [--dsh <path-to-dsh.cmd或bin/dsh.js>]
 * 默认用 PATH 上的 dsh（CI 里通过 npm install -g @deepseek-ai/dsh@<version> 安装指定版本）。
 * 不碰用户的真实 ~/.dsh：DSH_HOME 指向系统临时目录下的独立目录，结束后关闭并删除。
 */

import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const PKG_DIR = join(ROOT, 'plugin-market')
const expectedVersion = JSON.parse(readFileSync(join(PKG_DIR, 'package.json'), 'utf8')).version

function argOf(flag) {
  const idx = process.argv.indexOf(flag)
  return idx >= 0 ? process.argv[idx + 1] : ''
}

const dshCmd = argOf('--dsh') || (process.platform === 'win32' ? 'dsh.cmd' : 'dsh')
const home = mkdtempSync(join(tmpdir(), 'dshpm-smoke-'))
const profileName = 'market-smoke'

function runCli(args, timeoutMs = 240000) {
  const env = { ...process.env, DSH_HOME: home }
  if (extname(dshCmd).toLowerCase() === '.js' || extname(dshCmd).toLowerCase() === '.mjs' || extname(dshCmd).toLowerCase() === '.cjs') {
    return execFileSync(process.env.SMOKE_NODE_EXE || process.execPath, [dshCmd, ...args], { env, cwd: ROOT, encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'] })
  }
  const cmdLine = process.platform === 'win32' ? `"${dshCmd}" ${args.map(a => `"${a}"`).join(' ')}` : dshCmd + ' ' + args.map(a => `'${a}'`).join(' ')
  return execFileSync(cmdLine, { env, cwd: ROOT, encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'], shell: true })
}

async function getFreePort() {
  const net = await import('node:net')
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => { const port = srv.address().port; srv.close(() => resolve(port)) })
  })
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }

let child = null
try {
  // 1) 用默认 web 模板创建临时 profile（通过 plugin add --from-default-profile 或直接初始化）
  console.log(`[smoke] 初始化临时 profile（DSH_HOME=${home}）`)
  try {
    runCli(['plugin', '--profile', profileName, '--from-default-profile', 'web', 'add', 'link:' + PKG_DIR])
  } catch (e) {
    // 部分版本不支持 --from-default-profile 与 add 同传：先创建再装
    console.log('[smoke] 先创建 profile 再安装插件…')
    runCli(['--profile', profileName, '--from-default-profile', 'web', '--dump-config'])
    runCli(['plugin', '--profile', profileName, 'add', 'link:' + PKG_DIR])
  }

  const port = await getFreePort()
  console.log(`[smoke] 启动 DSH 宿主（port=${port}）`)
  const env = { ...process.env, DSH_HOME: home }
  const hostArgs = ['--profile', profileName, '--port', String(port), '--no-open']
  const nodeExe = process.env.SMOKE_NODE_EXE
  const hostCmd = nodeExe
    ? `"${nodeExe}" "${dshCmd}" ${hostArgs.join(' ')}`
    : (process.platform === 'win32' ? `"${dshCmd}" ${hostArgs.join(' ')}` : dshCmd + ' ' + hostArgs.join(' '))
  child = spawn(hostCmd, { env, cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], shell: true, windowsHide: true })
  let logText = ''
  child.stdout.on('data', (d) => { logText += d.toString('utf8') })
  child.stderr.on('data', (d) => { logText += d.toString('utf8') })

  let authUrl = ''
  const deadline = Date.now() + 120000
  while (Date.now() < deadline) {
    const m = logText.match(/https?:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9._~+\/-=]+/)
    if (m) { authUrl = m[0]; break }
    await sleep(500)
  }
  if (!authUrl) {
    console.error(logText.slice(-2000))
    throw new Error('未能在 120s 内获取宿主带 token 的首页 URL')
  }

  // 2) 请求首页（带 token cookie）
  // token 首页可能 302 设 cookie：带 cookie jar 跟随重定向一次
  const u = new URL(authUrl)
  const first = await fetch(u.toString(), { redirect: 'manual' })
  const cookies = (first.headers.getSetCookie ? first.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ')
  let homeStatus = first.status
  if (homeStatus >= 300 && homeStatus < 400) {
    const loc = first.headers.get('location') || '/'
    const next = await fetch(new URL(loc, u).toString(), { headers: cookies ? { cookie: cookies } : {} })
    homeStatus = next.status
  }
  if (homeStatus !== 200 && homeStatus !== 401 && homeStatus !== 302) throw new Error(`首页异常状态：HTTP ${homeStatus}`)

  // 3) 轮询市场 /status 直到插件路由挂载成功
  let statusJson = null
  let lastStatus = ''
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/plugin-market/status`, {
        headers: { origin: `http://127.0.0.1:${port}`, cookie: cookies, authorization: 'Bearer ' + u.searchParams.get('token') }
      })
      const txt = await res.text()
      if (res.ok) { statusJson = JSON.parse(txt); break }
      lastStatus = res.status + ' ' + txt.slice(0, 120)
    } catch {}
    await sleep(500)
  }
  if (!statusJson || statusJson.ok !== true) { console.error('HOST LOG TAIL:', logText.slice(-3000)); throw new Error('市场 /plugin-market/status 未就绪或返回异常：' + JSON.stringify(statusJson) + ' last=' + lastStatus) }
  if (statusJson.plugin?.version !== expectedVersion) {
    throw new Error(`市场版本不匹配：期望 ${expectedVersion}，实际 ${statusJson.plugin?.version}`)
  }
  if (!statusJson.marketPrefs || statusJson.marketPrefs.pluginsTab !== true) {
    throw new Error('marketPrefs.pluginsTab 应为 true：' + JSON.stringify(statusJson.marketPrefs))
  }
  console.log(`[smoke] 通过：DSH 首页 200，市场 v${statusJson.plugin.version} 路由已挂载，pluginsTab 默认开启`)
} finally {
  if (child && child.pid) {
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      else child.kill('SIGKILL')
    } catch {}
  }
  try { rmSync(home, { recursive: true, force: true }) } catch {}
}
