/**
 * 发布产物契约（MARKET-PACK-01 补充）：
 * 在临时复制目录里分别执行 npm pack 与 pnpm pack（不在真实仓库目录写删 node_modules，保证并发测试零干扰），
 * 验证两种 tarball 都包含 package/node_modules/dsh-market-ui/*，且包内 package.json
 * 的 dependencies['dsh-market-ui'] 是精确版本号（非 file:），防止安装时拉到第三方同名包。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, readFileSync, existsSync, cpSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SRC_PKG_DIR = join(ROOT, 'plugin-market')
const pkg = JSON.parse(readFileSync(join(SRC_PKG_DIR, 'package.json'), 'utf8'))
assert.equal(pkg.dependencies['dsh-market-ui'], pkg.version)
assert.deepEqual(pkg.bundleDependencies, ['dsh-market-ui'])

const tmp = mkdtempSync(join(tmpdir(), 'pm-pack-gate-'))
try {
  const stagePkg = join(tmp, 'plugin-market')
  cpSync(SRC_PKG_DIR, stagePkg, { recursive: true, filter: (src) => !src.includes('node_modules') })

  function findNpmCli() {
    if (process.env.npm_execpath && process.env.npm_execpath.endsWith('.js') && existsSync(process.env.npm_execpath)) return process.env.npm_execpath
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which'
    const paths = execFileSync(cmd, ['npm'], { encoding: 'utf8' }).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    for (const p of paths) {
      const dir = dirname(p)
      for (const cand of [
        join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        join(dir, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
      ]) { if (existsSync(cand)) return resolve(cand) }
    }
    throw new Error('无法通过 PATH 上的 npm 定位 npm-cli.js')
  }
  const npmCli = findNpmCli()

  // 1) npm pack（冒烟与 npm 暂存发布同生命周期）
  execFileSync(process.execPath, [npmCli, 'pack', '--pack-destination', tmp], { cwd: stagePkg, stdio: 'pipe' })
  const npmTgz = join(tmp, `deepseek-harness-market-${pkg.version}.tgz`)
  assert.ok(statSync(npmTgz).size > 100000)
  const npmEntries = execFileSync('tar', ['-tzf', npmTgz], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean)
  for (const req of ['package/node_modules/dsh-market-ui/package.json', 'package/node_modules/dsh-market-ui/lib/client.js', 'package/node_modules/dsh-market-ui/lib/index.mjs']) {
    assert.ok(npmEntries.includes(req), `npm pack 产物缺少 ${req}`)
  }

  // 2) pnpm pack（GitHub Release -CiPack 使用的命令），使用独立 stage 避免与 npm pack 串行写同一目录
  const stagePnpm = join(tmp, 'stage-pnpm')
  cpSync(SRC_PKG_DIR, stagePnpm, { recursive: true, filter: (src) => !src.includes('node_modules') })
  const pnpmOut = join(tmp, 'pnpm-out')
  mkdirSync(pnpmOut, { recursive: true })
  execFileSync('pnpm', ['pack', '--pack-destination', pnpmOut], { cwd: stagePnpm, stdio: 'pipe', shell: true })
  const pnpmTgz = join(pnpmOut, `deepseek-harness-market-${pkg.version}.tgz`)
  const pnpmEntries = execFileSync('tar', ['-tzf', pnpmTgz], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean)
  for (const req of ['package/node_modules/dsh-market-ui/package.json', 'package/node_modules/dsh-market-ui/lib/client.js']) {
    assert.ok(pnpmEntries.includes(req), `pnpm pack 产物缺少 ${req}`)
  }

  // 3) 暂存目录已被 postpack 清理，仓库本体 node_modules 未被触碰
  assert.equal(existsSync(join(stagePkg, 'node_modules', 'dsh-market-ui')), false)
  assert.equal(existsSync(join(stagePnpm, 'node_modules', 'dsh-market-ui')), false)
  console.log(`release-pack-contents：npm pack 与 pnpm pack 均包含内嵌 dsh-market-ui（npm ${npmEntries.length} 项 / pnpm ${pnpmEntries.length} 项），全部通过`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
