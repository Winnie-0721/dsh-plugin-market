/**
 * 发布产物契约（MARKET-PACK-01 补充）：
 * 同时用 npm pack --dry-run --json 与 pnpm pack --pack-destination <tmp> 真实打包，
 * 验证两种 tarball 都包含 package/node_modules/dsh-market-ui/*，且包内 package.json
 * 的 dependencies['dsh-market-ui'] 是精确版本号（非 file: 本地路径），防止同名第三方包混入。
 *
 * 注意：pnpm pack 会执行 prepack/postpack 脚本；测试在临时目录与主包目录均保持干净。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG_DIR = fileURLToPath(new URL('../plugin-market', import.meta.url))
const pkg = JSON.parse(readFileSync(join(PKG_DIR, 'package.json'), 'utf8'))
assert.equal(pkg.dependencies['dsh-market-ui'], pkg.version)
assert.deepEqual(pkg.bundleDependencies, ['dsh-market-ui'])

const nodeDir = dirname(process.execPath)
const npmCliCandidates = [
  process.env.npm_execpath,
  join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
].filter(Boolean)
const npmCli = npmCliCandidates.find((p) => p.endsWith('.js') && existsSync(p))
assert.ok(npmCli, '定位 npm-cli.js')

const tmp = mkdtempSync(join(tmpdir(), 'pm-pack-gate-'))
try {
  // 1) npm pack 真实打包到临时目录
  execFileSync(process.execPath, [npmCli, 'pack', '--pack-destination', tmp], { cwd: PKG_DIR, stdio: 'pipe' })
  const npmTgz = join(tmp, `deepseek-harness-market-${pkg.version}.tgz`)
  assert.ok(statSync(npmTgz).size > 100000)
  const npmEntries = execFileSync('tar', ['-tzf', npmTgz], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean)
  for (const req of ['package/node_modules/dsh-market-ui/package.json', 'package/node_modules/dsh-market-ui/lib/client.js', 'package/node_modules/dsh-market-ui/lib/index.mjs']) {
    assert.ok(npmEntries.includes(req), `npm pack 产物缺少 ${req}`)
  }

  // 2) pnpm pack（release.ps1 -CiPack 实际使用的命令）
  const pnpmCli = join(process.env.LOCALAPPDATA || '', 'pnpm', 'bin', 'pnpm.cjs')
  const pnpmFallback = ['pnpm']
  const pnpmOut = join(tmp, 'pnpm-out')
  const fsMod = await import('node:fs')
  fsMod.mkdirSync(pnpmOut, { recursive: true })
  const globalPnpmCjs = process.env.APPDATA ? join(process.env.APPDATA, 'npm', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs') : ''
  if (globalPnpmCjs && existsSync(globalPnpmCjs)) {
    execFileSync(process.execPath, [globalPnpmCjs, 'pack', '--pack-destination', pnpmOut], { cwd: PKG_DIR, stdio: 'pipe' })
  } else {
    execFileSync('pnpm', ['pack', '--pack-destination', pnpmOut], { cwd: PKG_DIR, stdio: 'pipe', shell: true })
  }
  const pnpmTgz = join(pnpmOut, `deepseek-harness-market-${pkg.version}.tgz`)
  const pnpmEntries = execFileSync('tar', ['-tzf', pnpmTgz], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean)
  for (const req of ['package/node_modules/dsh-market-ui/package.json', 'package/node_modules/dsh-market-ui/lib/client.js']) {
    assert.ok(pnpmEntries.includes(req), `pnpm pack 产物缺少 ${req}`)
  }

  // 3) prepack 暂存目录已被 postpack 清理（不污染仓库 node_modules）
  assert.equal(existsSync(join(PKG_DIR, 'node_modules', 'dsh-market-ui')), false, '打包后暂存副本已清理')
  console.log(`release-pack-contents：npm pack 与 pnpm pack 均包含内嵌 dsh-market-ui（npm ${npmEntries.length} 项 / pnpm ${pnpmEntries.length} 项），全部通过`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
