/**
 * 更新路径回归（门禁执行）：走官方 pluginManager.updateBundle，旧宿主才退回 installBundle。
 *
 * 背景：旧实现把 npm 更新改写成硬编码 registry.npmjs.org 的 tarball URL，
 * 绕开官方同名守卫——这会忽略镜像、让依赖脱离 registry 更新轨道，并且没有失败回装。
 * 官方 0.2.2+ 提供了 updateBundle(name, version, { registry, approvedBuilds, ... })，
 * 自带兼容预检与失败回装。本套件钉住改后的契约。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const host = readFileSync(join(here, '..', 'plugin-market', 'lib', 'index.js'), 'utf8')
const client = readFileSync(join(here, '..', 'plugin-market', 'ui-market', 'lib', 'client.js'), 'utf8')

let passed = 0
const failures = []
function check(name, fn) {
  try { fn(); passed += 1; console.log(`  ✓ ${name}`) }
  catch (error) { failures.push({ name, message: error.message }); console.log(`  ✗ ${name}\n      ${error.message}`) }
}

console.log('\n[1] 更新走官方 updateBundle，不再改写 tarball URL')

check('宿主不再存在 updateTarballSpec 与 registry.npmjs.org 硬编码', () => {
  assert.equal(host.includes('function updateTarballSpec'), false, '旧的 tarball 改写函数必须已删除')
  assert.equal(/registry\.npmjs\.org\/\$\{npm\}/.test(host), false, '不得再拼死 registry.npmjs.org 的 tarball URL')
})

check('runInstallJob 在 kind=update 时调用 manager.updateBundle', () => {
  assert.match(host, /const update = kind === 'update' \? officialUpdateTarget\(job\) : null/, '要有唯一的 update 目标判定')
  assert.match(host, /hasMethod\(manager, 'updateBundle'\)/, '要先探测官方 updateBundle 是否存在')
  assert.match(host, /manager\.updateBundle\(\s*update\.name,\s*update\.version/, '优先调用官方 updateBundle(name, version)')
})

check('安全边界：旧宿主没有 updateBundle 时拒绝更新，不回落 installBundle 绕过预检', () => {
  const runAt = host.indexOf('async function runInstallJob(job) {')
  const body = host.slice(runAt, runAt + 8000)
  assert.match(body, /else if \(kind === 'update'\) \{[\s\S]{0,600}return \{ ok: false/, '无 updateBundle 时 kind=update 必须明确返回失败')
  // 唯一的 installBundle 调用点只能排在 else if (kind === 'update') 拒绝分支之后（即只服务 kind !== 'update'）
  const guardAt = body.indexOf("else if (kind === 'update') {")
  const ibAt = body.indexOf('result = await manager.installBundle(spec,')
  assert.ok(guardAt !== -1 && ibAt > guardAt, 'installBundle 分支只能排在 update 拒绝分支之后')
})

check('officialUpdateTarget 支持 npm semver 与 git pinned commit，拒绝垃圾版本', () => {
  const start = host.indexOf('function officialUpdateTarget(job)')
  assert.ok(start >= 0, '要有 officialUpdateTarget')
  const body = host.slice(start, start + 1800)
  assert.match(body, /optionalText\(job\.npm\)/, '取 npm 名')
  assert.match(body, /optionalText\(job\.expectedVersion\)/, '取目录版本')
  assert.match(body, /SEMVER_LIKE\.test\(version\)/, '版本必须像 semver')
  assert.match(body, /job\.gitSpec/, 'N6：支持 git pinned commit 分支')
  assert.match(body, /pinnedGitSpec\(gitSpec\)/, '统一校验 Git 目标')
})

console.log('\n[2] 客户端把 kind 告诉服务端')

check('submitInstall 在更新时把 kind 放进请求体', () => {
  const start = client.indexOf('function submitInstall(')
  const body = client.slice(start, start + 2500)
  assert.match(body, /body\.kind/, '请求体要带 kind，服务端才知道这是更新')
  assert.match(body, /target\.kind/, 'kind 来自 target')
})

check('updateBundle 传的是 kind:"update"', () => {
  const start = client.indexOf('function updateBundle(')
  const body = client.slice(start, start + 800)
  assert.match(body, /kind:\s*"update"/, '更新必须标成 update')
})

console.log('\n[3] 安装路径的安全约束不变')

check('显式 spec 仍必须落在目录里', () => {
  assert.match(host, /not-in-catalog/, '目录校验必须还在')
})

check('install() 的显式 spec 匹配仍只认 spec/npm/url，不认 name', () => {
  const start = host.indexOf('async install(req, res)')
  const body = host.slice(start, start + 4000)
  assert.match(body, /resolveCatalogTarget\(items,/, '目标由纯函数 resolveCatalogTarget 解析（可信键为目录 id / npm / 仓库身份 / 目录 spec）')
  assert.doesNotMatch(body, /sameKey\(item\.name,/, '不把显示名加进可信 spec 匹配键')
})

console.log('\n[4] 错误的可诊断性')

check('already-installed 有专属文案与映射（仍保留）', () => {
  assert.match(client, /"err\.already-installed\.title"/, '客户端要有 already-installed 的专属文案')
  assert.match(client, /"already-installed":\s*true/, 'ERROR_PREFIXES 要登记这个码')
  assert.match(host, /already-installed/, '服务端要认识这个码')
})

console.log('')
if (failures.length > 0) {
  console.log(`更新路径：${passed}/${passed + failures.length} 通过，${failures.length} 失败`)
  process.exit(1)
}
console.log(`更新路径：${passed}/${passed} 通过`)
