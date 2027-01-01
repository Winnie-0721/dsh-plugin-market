/**
 * 校验 npm pack 产物内嵌正确的 dsh-market-ui 子包（发布前硬门禁，npm stage publish 与 CI 共用）。
 * 用法：在仓库根目录执行 `node scripts/check-pack-ui.mjs`（默认 --dry-run 打包，不留产物）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const PKG_DIR = join(ROOT, 'plugin-market')
const pkg = JSON.parse(readFileSync(join(PKG_DIR, 'package.json'), 'utf8'))
const dep = pkg.dependencies?.['dsh-market-ui']
if (typeof dep !== 'string' || dep !== pkg.version || dep.includes('file:')) {
  console.error(`dependencies['dsh-market-ui'] 必须是精确版本 ${pkg.version}（非 file:），当前 ${dep}`)
  process.exit(1)
}
if (!Array.isArray(pkg.bundleDependencies) || !pkg.bundleDependencies.includes('dsh-market-ui')) {
  console.error('bundleDependencies 未包含 dsh-market-ui')
  process.exit(1)
}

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

const raw = execFileSync(process.execPath, [npmCli, 'pack', '--dry-run', '--json'], { cwd: PKG_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const info = JSON.parse(raw.slice(raw.indexOf('[')))
const files = (info[0]?.files ?? []).map((f) => f.path.replace(/\\/g, '/'))
for (const req of ['node_modules/dsh-market-ui/package.json', 'node_modules/dsh-market-ui/lib/client.js', 'node_modules/dsh-market-ui/lib/index.mjs']) {
  if (!files.includes(req)) { console.error(`npm pack 产物缺少 ${req}`); process.exit(1) }
}
console.log(`check-pack-ui：npm pack --dry-run 通过，已内嵌 dsh-market-ui（共 ${files.length} 个文件）`)
