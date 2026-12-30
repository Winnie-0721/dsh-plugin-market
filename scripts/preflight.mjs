/**
 * 发布/打包前的一致性自检（P1-2，零依赖，Node 原生 fs）。
 *
 * 核对：
 *   1. cordis.patch.yml 中的包名 === package.json.name；
 *   2. lib/client.js 的 __ModuleLoader__.load({ id }) === package.json.name；
 *   3. 若声明了 icon：相对路径、在包根内、files 覆盖、扩展名白名单、≤256 KiB；
 *   4. exports 包含 ./package.json 与 ./client，files 包含 lib、locale 等声明项。
 *
 * 在仓库根执行：node scripts/preflight.mjs
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const PKG_DIR = join(ROOT, 'plugin-market')
const MAX_ICON_BYTES = 256 * 1024
const ICON_EXTS = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp'])

export function runPreflight(options = {}) {
  const pkgDir = options.pkgDir ? resolve(options.pkgDir) : PKG_DIR
  const root = options.root ? resolve(options.root) : ROOT
  const errors = []
  const pkgPath = join(pkgDir, 'package.json')
  if (!existsSync(pkgPath)) return { ok: false, errors: [`缺少 ${pkgPath}`] }
  let pkg
  try { pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) }
  catch (e) { return { ok: false, errors: [`package.json 不是合法 JSON：${e.message}`] } }

  // 1) patch 里的 name 与 package.json.name 一致（patch 是纯字符串模板，取 name: 行核对）
  const patchPath = join(pkgDir, 'cordis.patch.yml')
  if (!existsSync(patchPath)) errors.push('缺少 cordis.patch.yml')
  else {
    const patch = readFileSync(patchPath, 'utf8')
    const nameMatch = patch.match(/^\s*name:\s*['"]?([^'"\s#]+)['"]?\s*$/m)
    if (!nameMatch) errors.push('cordis.patch.yml 里找不到 name 字段')
    else if (nameMatch[1] !== pkg.name) errors.push(`cordis.patch.yml name (${nameMatch[1]}) 与 package.json.name (${pkg.name}) 不一致`)
  }

  // 2) 客户端 bundle 的 __ModuleLoader__.load id === package.json.name
  const clientPath = join(pkgDir, 'lib', 'client.js')
  if (!existsSync(clientPath)) errors.push('缺少 lib/client.js')
  else {
    const client = readFileSync(clientPath, 'utf8')
    const idMatch = client.match(/__ModuleLoader__\.load\s*\(\s*\{[\s\S]*?id\s*:\s*['"]([^'"]+)['"]/)
    if (!idMatch) errors.push('lib/client.js 里找不到 __ModuleLoader__.load 的 id')
    else if (idMatch[1] !== pkg.name) errors.push(`client.js 模块 id (${idMatch[1]}) 与 package.json.name (${pkg.name}) 不一致`)
  }

  // 3) icon 契约（按官方 package-meta.ts 的规则）
  if (pkg.icon !== undefined && pkg.icon !== null) {
    if (typeof pkg.icon !== 'string' || pkg.icon.trim() === '' || /^([A-Za-z]:|[A-Za-z][A-Za-z0-9+.-]*:|[/\\])/.test(pkg.icon)) {
      errors.push('package.json icon 必须是包内相对文件路径')
    } else {
      const target = resolve(pkgDir, pkg.icon)
      if (!target.startsWith(pkgDir + sep)) errors.push('icon 路径越出了包根目录')
      else {
        if (!existsSync(target) || !statSync(target).isFile()) errors.push(`icon 文件不存在：${pkg.icon}`)
        else {
          const size = statSync(target).size
          if (size > MAX_ICON_BYTES) errors.push(`icon 超过 256 KiB 上限（${size} B）`)
          if (!ICON_EXTS.has(extname(target).toLowerCase())) errors.push(`icon 扩展名不在官方白名单（${extname(target)}）`)
        }
        const files = Array.isArray(pkg.files) ? pkg.files : []
        const rel = pkg.icon.replace(/\\/g, '/')
        const covered = files.some((entry) => typeof entry === 'string' && (rel === entry || rel.startsWith(entry.replace(/\/+$/, '') + '/') || entry === '.'))
        if (!covered) errors.push(`package.json files 未包含 icon（${rel}）`)
      }
    }
  }

  // 4) 基本 exports / files 自洽
  if (!pkg.exports || typeof pkg.exports['./package.json'] !== 'string') errors.push('exports 缺少 ./package.json（宿主读 display meta 需要）')
  if (!pkg.exports || typeof pkg.exports['./client'] !== 'string') errors.push('exports 缺少 ./client')
  const localeDir = join(pkgDir, 'locale')
  if (existsSync(localeDir) && (!Array.isArray(pkg.files) || !pkg.files.includes('locale'))) {
    errors.push('存在 locale/ 目录但 files 未包含 locale')
  }

  return { ok: errors.length === 0, errors, version: pkg.version, name: pkg.name }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = runPreflight()
  if (!result.ok) {
    console.error('preflight 失败：')
    for (const e of result.errors) console.error('  ✗ ' + e)
    process.exit(1)
  }
  console.log(`preflight 通过：${result.name}@${result.version}`)
}
