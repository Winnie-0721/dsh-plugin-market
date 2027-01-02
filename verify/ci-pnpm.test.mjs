/**
 * CI 工具链回归（MARKET-GATE-01）：
 * 53188778771 的 gate job 失败的唯一原因，是跑 release.ps1 -LocalOnly 时
 * verify/release-pack-contents.test.mjs 要执行 `pnpm pack`，而干净的 windows-latest runner 上没有 pnpm。
 * 这个测试钉住两件事，防止再回退：
 *   1. 每个跑离线门禁（release.ps1 -LocalOnly）或双 pack 测试的 CI job 都显式安装 pnpm，且版本写死（不是 'latest'）；
 *   2. 每个 job 都把 Node 与 pnpm 版本打进日志，日后红绿都能回溯到具体工具链版本。
 *
 * 用法：node verify/ci-pnpm.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const ci = readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8')

let passed = 0
const failures = []
function check(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push({ name, message: error.message })
    console.log(`  ✗ ${name}\n      ${error.message}`)
  }
}

/** 取出某个顶层 job 的文本（到下一个同级 job 或文件末）。 */
function jobBlock(text, jobName) {
  const lines = text.split('\n')
  const start = lines.findIndex((l) => new RegExp(`^  ${jobName}:\\s*$`).test(l))
  assert.ok(start !== -1, `找不到 job: ${jobName}`)
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^ {2}\S/.test(lines[i])) { end = i; break }
  }
  return lines.slice(start, end).join('\n')
}

const gate = jobBlock(ci, 'gate')
const hostSmoke = jobBlock(ci, 'host-smoke')

console.log('\n[1] 跑离线门禁 / 双 pack 测试的 job 必须显式安装固定版本 pnpm')
for (const [name, block] of [['gate', gate], ['host-smoke', hostSmoke]]) {
  check(`${name} 使用 pnpm/action-setup@v4`, () => {
    assert.match(block, /uses:\s*pnpm\/action-setup@v4/, `${name} 缺少 pnpm/action-setup 步骤`)
  })
  check(`${name} 的 pnpm 版本写死为具体版本（不是 latest）`, () => {
    // 行首锚定：不能命中矩阵的 `dsh-version: [...]` 那一行（第一次写就踩了这个假阴性）
    const m = block.match(/^\s+version:\s*'?([^'\n]+?)'?\s*$/m)
    assert.ok(m, `${name} 的 pnpm/action-setup 没有 version 字段`)
    assert.match(m[1].trim(), /^\d+\.\d+\.\d+$/, `${name} 的 pnpm version 必须是精确版本，实际 ${m[1]}`)
  })
  check(`${name} 的 node 版本写死为 24.22.3`, () => {
    assert.match(block, /node-version:\s*'24\.22\.3'/, `${name} 缺 node-version: '24.22.3'`)
  })
  check(`${name} 把 Node 与 pnpm 版本打进日志`, () => {
    assert.match(block, /node --version/, `${name} 没有 node --version 步骤`)
    assert.match(block, /pnpm --version/, `${name} 没有 pnpm --version 步骤`)
  })
}

console.log('\n[2] 不因 CI 测试触发真实发布')
check('ci.yml 里不出现 npm stage publish / npm publish / 打标签命令', () => {
  const live = ci.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
  assert.equal(/npm\s+(stage\s+)?publish/.test(live), false, 'ci.yml 不得包含发布命令')
  assert.equal(/git\s+tag\b/.test(live), false, 'ci.yml 不得创建 git tag')
})

console.log('')
if (failures.length > 0) {
  console.log(`CI 工具链回归：${passed}/${passed + failures.length} 通过，${failures.length} 失败`)
  for (const f of failures) console.log(`  - ${f.name}`)
  process.exitCode = 1
} else {
  console.log(`CI 工具链回归：${passed}/${passed} 全通过`)
}
