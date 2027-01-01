/**
 * prepack：把主包内的 ui-market/ 子包暂存为 node_modules/dsh-market-ui，
 * 供 package.json 的 bundleDependencies 随主包 tarball 一起内嵌分发。
 *
 * 为什么不用 `dsh-market-ui: file:ui-market` 依赖：
 *   1. npm 官方不建议公开发布包依赖本地 file: 路径；实测安装主包 tgz 后 pnpm 会把它记成
 *      `link:<root>/ui-market`（指向 profile 根目录下不存在的路径），导致 UI 行 ModuleNotFoundError。
 *   2. npm registry 上的 `dsh-market-ui` 包名已被第三方占用，裸依赖版本号若不内嵌会去拉别人的包。
 * bundleDependencies + prepack 暂存后，pnpm/npm 安装主包 tgz 时直接使用内嵌的 dsh-market-ui。
 */
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const pkgDir = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
const subPkg = JSON.parse(readFileSync(join(pkgDir, 'ui-market', 'package.json'), 'utf8'))
const depSpec = pkg.dependencies?.['dsh-market-ui']
if (subPkg.name !== 'dsh-market-ui') throw new Error('ui-market/package.json name 必须是 dsh-market-ui')
if (typeof depSpec !== 'string' || depSpec !== subPkg.version || depSpec !== pkg.version) {
  throw new Error(`主包 version (${pkg.version})、dependencies['dsh-market-ui'] (${depSpec}) 与 ui-market version (${subPkg.version}) 必须三者一致`)
}
if (!Array.isArray(pkg.bundleDependencies) || !pkg.bundleDependencies.includes('dsh-market-ui')) {
  throw new Error('package.json bundleDependencies 必须包含 dsh-market-ui')
}

const dest = join(pkgDir, 'node_modules', 'dsh-market-ui')
rmSync(dest, { recursive: true, force: true })
mkdirSync(dirname(dest), { recursive: true })
cpSync(join(pkgDir, 'ui-market'), dest, { recursive: true })
console.error(`[prepack] 已暂存内嵌 UI 组件 dsh-market-ui@${subPkg.version} -> node_modules/dsh-market-ui`)
