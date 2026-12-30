/**
 * 市场自更新通道的回归测试（离线、确定性）。
 *
 * 为什么必须覆盖这几条：这条链路上任何一处放宽都会变成「装了一个没验过的东西」——
 * 版本比较错会让「已是最新」骗人，路径/哈希/产物自证三道校验少一道就等于没有校验。
 * 另外 apply() 必须证明自己**在拒绝时根本没有调用 pluginManager**，否则「拒绝」只是文案。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

import {
  buildSources,
  compareVersions,
  createSelfUpdater,
  inferSelfUpdateChannel,
  isNewer,
  isReleaseTarballPath,
  isSha256Hex,
  parseVersion,
  pickLatestVersion,
  readArtifactManifest,
  readIndex,
  verifySha256Hex,
} from '../plugin-market/lib/self-update.js'

let passed = 0
const failures = []
function check(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push({ name, error })
    console.log(`  ✗ ${name}\n      ${error.message}`)
  }
}
async function checkAsync(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push({ name, error })
    console.log(`  ✗ ${name}\n      ${error.message}`)
  }
}

// ── 造一个真实的 USTAR tarball（不引 tar 库：读端解析的就是这个格式）──
function tarEntry(name, content) {
  const header = Buffer.alloc(512)
  header.write(name, 0, 100, 'utf8')
  header.write('0000644\0', 100, 8, 'ascii')
  header.write('0000000\0', 108, 8, 'ascii')
  header.write('0000000\0', 116, 8, 'ascii')
  header.write(`${content.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii')
  header.write('00000000000\0', 136, 12, 'ascii')
  header.write('        ', 148, 8, 'ascii')
  header.write('0', 156, 1, 'ascii')
  let sum = 0
  for (const byte of header) sum += byte
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  const padded = Buffer.alloc(Math.ceil(content.length / 512) * 512)
  Buffer.from(content).copy(padded)
  return Buffer.concat([header, padded])
}

function makeTarball(name, version, extraFiles = []) {
  const parts = [tarEntry('package/package.json', JSON.stringify({ name, version, dsh: { bundle: {} } }))]
  for (const [file, body] of extraFiles) parts.push(tarEntry(file, body))
  parts.push(Buffer.alloc(1024)) // 两个空块结尾
  return gzipSync(Buffer.concat(parts))
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

// ── 1. 版本比较 ─────────────────────────────────────────────────────
console.log('\n[1] 版本比较（MAJOR.MINOR.PATCH + beta/rc/dev 预发布）')
check('1.2.0 < 1.10.0（按数字比，不是字典序）', () => {
  assert.equal(compareVersions('1.2.0', '1.10.0'), -1)
})
check('v 前缀与去前缀等价', () => {
  assert.equal(compareVersions('v1.2.3', '1.2.3'), 0)
})
check('2.0.0 > 1.99.99', () => {
  assert.equal(compareVersions('2.0.0', '1.99.99'), 1)
})
check('支持 beta/rc/dev 通道的版本比较（同基础版正式版 > rc > beta > dev，序号按数字比）', () => {
  assert.deepEqual(parseVersion('v1.2.3-rc.4'), { major: 1, minor: 2, patch: 3, pre: 'rc', preNum: 4 })
  assert.equal(compareVersions('1.2.3-rc.1', '1.2.3'), -1)
  assert.equal(compareVersions('1.2.3', '1.2.3-rc.9'), 1)
  assert.equal(compareVersions('1.2.3-rc.1', '1.2.3-beta.9'), 1)
  assert.equal(compareVersions('1.2.3-beta.2', '1.2.3-dev.9'), 1)
  assert.equal(compareVersions('1.2.3-beta.10', '1.2.3-beta.2'), 1)
  assert.equal(compareVersions('1.2.3-rc.1', '1.2.3-rc.1'), 0)
  assert.equal(isNewer('1.2.3-rc.2', '1.2.3-rc.1'), true)
  assert.equal(isNewer('1.2.3-beta.1', '1.2.3-beta.2'), false)
})
check('不可解析的版本一律返回 null（乱字符串、缺段、非 beta/rc/dev 预发布）', () => {
  for (const bad of ['1.2', '1.2.3.4', '1.2.3-alpha.1', '1.2.3-rc', '1.2.3-rc.x', '1.2.3+build.7', '', 'x.y.z', null, undefined, 123]) {
    assert.equal(parseVersion(bad), null, `parseVersion 应拒绝 ${String(bad)}`)
    assert.equal(compareVersions(bad, '1.0.0'), null, `compareVersions 应当拒绝 ${String(bad)}`)
  }
})
check('isNewer 只在严格更高时为真', () => {
  assert.equal(isNewer('1.0.1', '1.0.0'), true)
  assert.equal(isNewer('1.0.0', '1.0.0'), false)
  assert.equal(isNewer('0.9.9', '1.0.0'), false)
})
check('isNewer 对不可比较的版本返回 null，不折叠成「没有更新」', () => {
  assert.equal(isNewer('1.1.6', '1.1.5-alpha.1'), null)
  assert.equal(isNewer('1.1.6', '1.1.5+build.7'), null)
  assert.equal(isNewer('1.1.6', 'garbage'), null)
})
check('inferSelfUpdateChannel 按当前已装版本推导默认通道', () => {
  assert.equal(inferSelfUpdateChannel('1.2.0-beta.3'), 'beta')
  assert.equal(inferSelfUpdateChannel('1.2.0-rc.1'), 'beta')
  assert.equal(inferSelfUpdateChannel('1.2.0-dev.5'), 'dev')
  assert.equal(inferSelfUpdateChannel('1.2.0'), 'stable')
})
checkAsync('本机版本不可解析时 check 如实报通道不可用（不是「已是最新」）', async () => {
  let called = 0
  const updater = createSelfUpdater({ current: '1.1.5-alpha.1', fetchImpl: async () => { called += 1; return { ok: true, status: 200, text: async () => '{}' } } })
  const result = await updater.check()
  assert.equal(result.ok, false)
  assert.equal(result.code, 'self-update-unavailable')
  assert.equal(called, 0, '本机版本不可解析时不应打网络')
})
checkAsync('本机是合法预发布版本（1.1.5-rc.1）时可与更新候选比较', async () => {
  const fetchImpl = npmFetch('1.1.6')
  const updater = createSelfUpdater({ current: '1.1.5-rc.1', fetchImpl, logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, true)
  assert.equal(result.updateAvailable, true)
})
check('pickLatestVersion 取最大且忽略垃圾项', () => {
  assert.equal(pickLatestVersion(['1.0.10', 'v1.0.2', 'bogus', '1.1.0', '1.0.9']), '1.1.0')
  assert.equal(pickLatestVersion(['bogus', '']), null)
})

// ── 2. 清单校验 ─────────────────────────────────────────────────────
console.log('\n[2] index.json 的路径与哈希校验')
check('tarball 路径必须落在 releases/*.tgz', () => {
  assert.equal(isReleaseTarballPath('releases/deepseek-harness-market-1.1.0.tgz'), true)
  for (const bad of ['../evil.tgz', 'releases/../../evil.tgz', '/abs/evil.tgz', 'releases/x.tar', 'https://cdn/x.tgz', null]) {
    assert.equal(isReleaseTarballPath(bad), false, `应当拒绝 ${String(bad)}`)
  }
})
check('sha256 必须是 64 位十六进制', () => {
  assert.equal(isSha256Hex('a'.repeat(64)), true)
  assert.equal(isSha256Hex('A'.repeat(64)), false)
  assert.equal(isSha256Hex('a'.repeat(63)), false)
})
check('verifySha256Hex 认可正确哈希、拒绝被改过的字节', () => {
  const bytes = Buffer.from('hello')
  assert.equal(verifySha256Hex(bytes, sha256(bytes)).ok, true)
  assert.equal(verifySha256Hex(Buffer.from('hellp'), sha256(bytes)).ok, false)
  assert.equal(verifySha256Hex(bytes, 'not-a-hash').ok, false)
})
check('readIndex 丢掉结构不对的条目，并在缺 latest 时自己推', () => {
  const index = readIndex({
    versions: [
      { version: '1.0.0', tag: 'v1.0.0', tarball: 'releases/a-1.0.0.tgz', sha256: 'b'.repeat(64), versionCode: 10000 },
      { version: 'nope', tarball: 'releases/b.tgz' },
      { version: '1.1.0', tag: 'v1.1.0', tarball: '../evil.tgz', sha256: 'c'.repeat(64) },
    ],
  })
  assert.equal(index.versions.length, 2, '只有两个版本结构合法')
  assert.equal(index.latest.version, '1.1.0', 'latest 缺失时按最高版本推')
  const suspicious = index.versions.find((entry) => entry.version === '1.1.0')
  assert.equal(suspicious.tarball, null, '路径不合法的 tarball 必须被置空，而不是原样采信')
})
check('readIndex 对不认识的结构返回 null', () => {
  assert.equal(readIndex(null), null)
  assert.equal(readIndex({}), null)
  assert.equal(readIndex({ versions: [], latest: 42 }), null)
})

// ── 3. 产物自证 ─────────────────────────────────────────────────────
console.log('\n[3] 产物自证（解 tarball 读 package/package.json）')
check('能读出包名与版本', () => {
  const verdict = readArtifactManifest(makeTarball('deepseek-harness-market', '1.1.0'))
  assert.equal(verdict.ok, true)
  assert.equal(verdict.name, 'deepseek-harness-market')
  assert.equal(verdict.version, '1.1.0')
})
check('没有 package/package.json 的 tarball 被拒绝', () => {
  const bytes = gzipSync(Buffer.concat([tarEntry('package/other.json', '{}'), Buffer.alloc(1024)]))
  assert.equal(readArtifactManifest(bytes).ok, false)
})
check('不是 tarball 的字节被拒绝（不抛异常）', () => {
  assert.equal(readArtifactManifest(Buffer.from('not a tarball')).ok, false)
})

// ── 4. check() 的源选择与缓存 ────────────────────────────────────────
console.log('\n[4] check()：源顺序、版本判定、10 分钟缓存')

const REPO_INDEX = (version, tarballVersion = version) => ({
  channel: 'jsdelivr',
  latest: { version, tag: `v${version}`, versionCode: 10100, tarball: `releases/deepseek-harness-market-${tarballVersion}.tgz`, sha256: 'd'.repeat(64), bytes: 1234, build: '+1.abc1234', releasedAt: '2026-10-04T00:00:00Z' },
  versions: [],
})

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) }
}

function fakeFetch(routes) {
  const calls = []
  const impl = async (url) => {
    calls.push(String(url))
    for (const [pattern, responder] of routes) {
      if (String(url).includes(pattern)) {
        const out = typeof responder === 'function' ? responder(url) : responder
        // 返回 null/undefined 表示「这条不匹配」，继续看后面的规则。
        if (out !== null && out !== undefined) return out
      }
    }
    return { ok: false, status: 404, text: async () => 'not found' }
  }
  impl.calls = calls
  return impl
}

await checkAsync('标签列表 → 该标签的 index.json → 判定有更新', async () => {
  const fetchImpl = fakeFetch([
    ['data.jsdelivr.com', jsonResponse({ versions: [{ version: '1.0.0' }, { version: '1.1.0' }, { version: '1.0.9' }] })],
    ['releases/index.json', jsonResponse(REPO_INDEX('1.1.0'))],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.2', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, true)
  assert.equal(result.latest, '1.1.0')
  assert.equal(result.updateAvailable, true)
  assert.equal(result.installable, true)
  assert.equal(result.channel, 'jsdelivr-tags')
  assert.equal(result.url, 'https://cdn.jsdelivr.net/gh/Winnie-0721/dsh-plugin-market@v1.1.0/releases/deepseek-harness-market-1.1.0.tgz')
  assert.equal(result.sha256, 'd'.repeat(64))
})

await checkAsync('当前版本等于最新：updateAvailable=false（不提示更新）', async () => {
  const fetchImpl = fakeFetch([
    ['data.jsdelivr.com', jsonResponse({ versions: [{ version: '1.1.0' }] })],
    ['releases/index.json', jsonResponse(REPO_INDEX('1.1.0'))],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.1.0', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, true)
  assert.equal(result.updateAvailable, false)
  assert.equal(result.installable, false)
})

await checkAsync('第一个源不可用时继续问下一个，且如实记下每个源的原因', async () => {
  const fetchImpl = fakeFetch([
    ['api.github.com', { ok: false, status: 403, text: async () => '{"message":"API rate limit exceeded"}' }],
    ['data.jsdelivr.com', { ok: false, status: 503, text: async () => '' }],
    ['@main/releases/index.json', jsonResponse(REPO_INDEX('1.1.0'))],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.0', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, true)
  assert.equal(result.channel, 'jsdelivr-index')
  assert.ok(result.attempts.some((attempt) => /403/.test(attempt.reason)), 'GitHub 限流要留记录')
  assert.ok(result.attempts.some((attempt) => /503/.test(attempt.reason)), '镜像 503 也要留记录')
})

await checkAsync('源报了一个更高版本却拿不到它的清单时，不得用更旧的候选盖成「已是最新」', async () => {
  // 真实场景（v1.1.6 起）：GitHub Release 附件缺 digest → 回落到该标签的 releases/index.json，
  // 而这份清单自 v1.1.6 起已从仓库下线 → 404；同时 jsDelivr 只索引到旧版本。
  // 修复前：best = 旧的 1.1.5，updateAvailable = false → 界面显示「插件市场已是最新（v1.1.5）」。
  const fetchImpl = fakeFetch([
    ['api.github.com', jsonResponse({ tag_name: 'v1.1.6', assets: [{ name: 'deepseek-harness-market-1.1.6.tgz' }] })],
    ['data.jsdelivr.com', jsonResponse({ versions: [{ version: '1.1.5' }] })],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.1.5', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, false, '不得报成功')
  assert.equal(result.code, 'self-update-unavailable')
  assert.match(result.message, /1\.1\.6/, '要说清是哪个版本验不了')
  assert.notEqual(result.updateAvailable, false, 'updateAvailable 不得是 false（那是「已是最新」的谎）')
})

await checkAsync('正常的「有更新」路径不受影响（1.1.5 → 1.1.6）', async () => {
  const fetchImpl = fakeFetch([
    ['api.github.com', jsonResponse({ tag_name: 'v1.1.6', assets: [{ name: 'deepseek-harness-market-1.1.6.tgz' }] })],
    ['data.jsdelivr.com', jsonResponse({ versions: [{ version: '1.1.5' }, { version: '1.1.6' }] })],
    ['releases/index.json', jsonResponse(REPO_INDEX('1.1.6'))],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.1.5', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, true)
  assert.equal(result.updateAvailable, true, '必须有更新（这条与上一条共同保证「不谎称已是最新」的修复没有误伤正常路径）')
  assert.equal(result.latest, '1.1.6')
})

await checkAsync('第一个源就给出更高版本时早退出，不再问其余源', async () => {  const fetchImpl = fakeFetch([
    ['api.github.com', jsonResponse({ tag_name: 'v1.1.0' })],
    ['releases/index.json', jsonResponse(REPO_INDEX('1.1.0'))],
    ['data.jsdelivr.com', jsonResponse({ versions: [{ version: '9.9.9' }] })],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.0', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.latest, '1.1.0')
  assert.equal(result.channel, 'github-release')
  assert.equal(fetchImpl.calls.some((url) => url.includes('data.jsdelivr.com')), false, '已有明确答案就不该再问 jsDelivr')
})

await checkAsync('GitHub 附件带 digest：不查仓库里的 releases/index.json 也能给出可安装条目', async () => {
  const digestHex = 'a'.repeat(64)
  const fetchImpl = fakeFetch([
    ['api.github.com', jsonResponse({
      tag_name: 'v1.1.0',
      published_at: '2026-10-05T17:33:36Z',
      assets: [
        { name: 'deepseek-harness-market-1.1.0.tgz', size: 465679, digest: `sha256:${digestHex}` },
        { name: 'version.json', size: 219, digest: `sha256:${'b'.repeat(64)}` },
      ],
    })],
    // 故意不给 releases/index.json：releases/ 目录已从仓库移除，GitHub 源必须自给自足。
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.0', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, true)
  assert.equal(result.channel, 'github-release')
  assert.equal(result.latest, '1.1.0')
  assert.equal(result.updateAvailable, true)
  assert.equal(result.installable, true)
  assert.equal(result.sha256, digestHex, 'sha256 来自附件 digest')
  assert.equal(result.bytes, 465679, '字节数来自附件 size')
  assert.equal(result.versionCode, 10100, 'versionCode 由版本号按公式算出')
  assert.equal(result.releasedAt, '2026-10-05T17:33:36Z')
  assert.equal(result.url, 'https://cdn.jsdelivr.net/gh/Winnie-0721/dsh-plugin-market@v1.1.0/releases/deepseek-harness-market-1.1.0.tgz')
  assert.equal(fetchImpl.calls.some((url) => url.includes('releases/index.json')), false, '不该再去仓库里找清单')
})

await checkAsync('GitHub 附件缺 digest 时退回老路：仍按标签里的 index.json 取条目', async () => {
  const fetchImpl = fakeFetch([
    ['api.github.com', jsonResponse({ tag_name: 'v1.1.0', assets: [{ name: 'deepseek-harness-market-1.1.0.tgz', size: 123 }] })],
    ['releases/index.json', jsonResponse(REPO_INDEX('1.1.0'))],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.0', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, true)
  assert.equal(result.channel, 'github-release')
  assert.equal(result.sha256, 'd'.repeat(64), '退回清单里的哈希')
})

await checkAsync('三个源都挂了：如实报不可用，并带三条源记录（外加有界的标签探测）', async () => {
  const fetchImpl = fakeFetch([])
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.0', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'self-update-unavailable')
  const sourceAttempts = result.attempts.filter((attempt) => attempt.id !== 'tag-probe')
  assert.equal(sourceAttempts.length, 4, 'npm registry + 三个列表源各留一条记录')
  assert.ok(sourceAttempts.every((attempt) => attempt.ok === false))
  // 列表全挂时仍会探一次标签（任意标签是按需取的，可能只有它通），但必须有界。
  assert.equal(result.attempts.filter((attempt) => attempt.id === 'tag-probe').length, 3)
})

await checkAsync('10 分钟内复用缓存，不再打网络', async () => {
  const fetchImpl = fakeFetch([
    ['data.jsdelivr.com', jsonResponse({ versions: [{ version: '1.1.0' }] })],
    ['releases/index.json', jsonResponse(REPO_INDEX('1.1.0'))],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.0', logger: { warn() {} } })
  await updater.check({ force: true })
  const afterFirst = fetchImpl.calls.length
  await updater.check({})
  assert.equal(fetchImpl.calls.length, afterFirst, '第二次应命中缓存')
  await updater.check({ force: true })
  assert.ok(fetchImpl.calls.length > afterFirst, 'force 必须绕过缓存')
})

await checkAsync('标签列表慢了一拍（刚发版）时改用 @main 的清单：不能因为第一个源半残就放弃', async () => {
  // 实测场景：刚推完 v1.1.0，jsDelivr 的标签列表还只有 1.0.2，而 @v1.0.2/releases/index.json
  // 是 404（那个版本还没有 releases/ 目录）；此时 @main 上的清单已经是 1.1.0。
  const fetchImpl = fakeFetch([
    ['data.jsdelivr.com', jsonResponse({ versions: [{ version: '1.0.0' }, { version: '1.0.2' }] })],
    ['@v1.0.2/releases/index.json', { ok: false, status: 404, text: async () => 'not found' }],
    ['releases/index.json', jsonResponse(REPO_INDEX('1.1.0'))],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.2', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, true, '第一个源半残不该让整次检查失败')
  assert.equal(result.latest, '1.1.0')
  assert.equal(result.updateAvailable, true)
  assert.equal(result.channel, 'jsdelivr-index')
  assert.ok(result.attempts.some((attempt) => attempt.ok === false && /404/.test(attempt.reason)), '半残的源要留下失败记录')
})

await checkAsync('多个源都给出条目时取最高的那一个（缓存新鲜度不一致，取高才不会漏更新）', async () => {
  const fetchImpl = fakeFetch([
    ['data.jsdelivr.com', jsonResponse({ versions: [{ version: '1.1.0' }] })],
    ['@v1.1.0/releases/index.json', jsonResponse(REPO_INDEX('1.1.0'))],
    ['@main/releases/index.json', jsonResponse(REPO_INDEX('1.2.0'))],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.1.0', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.latest, '1.2.0', '没有「明确更高」时要把其余源也问完，取最高的')
  assert.equal(result.updateAvailable, true)
})

await checkAsync('GitHub 限流时结论不受影响（它只是一个源，不是前提）', async () => {
  const fetchImpl = fakeFetch([
    ['api.github.com', { ok: false, status: 403, text: async () => '{"message":"API rate limit exceeded"}' }],
    ['data.jsdelivr.com', jsonResponse({ versions: [{ version: '1.1.0' }] })],
    ['@v1.1.0/releases/index.json', jsonResponse(REPO_INDEX('1.1.0'))],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.0', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, true)
  assert.equal(result.latest, '1.1.0')
  assert.equal(result.channel, 'jsdelivr-tags')
})

// ── 5. apply()：N5 自更新走官方 updateBundle ─────────────────────────────
console.log('\n[5] apply()：npm 权威版本源 + 官方 updateBundle + 回装语义')

function npmFetch(version, extra = []) {
  return fakeFetch([
    ['registry.npmmirror.com', jsonResponse({ name: 'deepseek-harness-market', version })],
    ...extra,
  ])
}

function updateManager(outcome) {
  const calls = []
  return {
    calls,
    updateBundle: async (name, version, options) => {
      calls.push({ name, version, options })
      return typeof outcome === 'function' ? outcome(name, version, options) : outcome
    }
  }
}

const SUCCESS_OUTCOME = { from: '1.0.0', to: '1.1.0', step: 'install', result: { application: 'restart-required', changed: true, stage: 'install', target: 'deepseek-harness-market' } }

await checkAsync('已是最新时不做任何下载、不调用安装', async () => {
  const fetchImpl = npmFetch('1.1.0')
  const manager = updateManager(SUCCESS_OUTCOME)
  const updater = createSelfUpdater({ fetchImpl, current: '1.1.0', manager, logger: { warn() {} } })
  const result = await updater.apply()
  assert.equal(result.ok, true)
  assert.equal(result.application, 'up-to-date')
  assert.equal(manager.calls.length, 0)
  assert.equal(fetchImpl.calls.filter((url) => url.endsWith('.tgz')).length, 0, '不该下载 tarball')
})

await checkAsync('新宿主：自更新走官方 updateBundle（带 requestId，不再下载本地 tgz）', async () => {
  const fetchImpl = npmFetch('1.1.0')
  const manager = updateManager(SUCCESS_OUTCOME)
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.0', manager, cacheMs: 0, logger: { warn() {} } })
  const result = await updater.apply()
  assert.equal(result.ok, true)
  assert.equal(result.application, 'restart-required')
  assert.equal(result.from, '1.0.0')
  assert.equal(result.to, '1.1.0')
  assert.equal(result.requiresRestart, true, '宿主明说 restart-required 才要求重启')
  assert.equal(manager.calls.length, 1)
  assert.equal(manager.calls[0].name, 'deepseek-harness-market')
  assert.equal(manager.calls[0].version, '1.1.0')
  assert.equal(typeof manager.calls[0].options.requestId, 'string', '必须传 requestId 用于追踪进度')
  assert.equal(fetchImpl.calls.filter((url) => url.endsWith('.tgz')).length, 0, '走官方通道时不必下载 tarball')
})

await checkAsync('updateBundle 成功但宿主说 applied（热生效）⇒ requiresRestart 必须为 false', async () => {
  const manager = updateManager({ from: '1.0.0', to: '1.1.0', step: 'install', result: { application: 'applied', changed: true } })
  const updater = createSelfUpdater({ fetchImpl: npmFetch('1.1.0'), current: '1.0.0', manager, cacheMs: 0, logger: { warn() {} } })
  const result = await updater.apply()
  assert.equal(result.ok, true)
  assert.equal(result.application, 'applied')
  assert.equal(result.requiresRestart, false, '热生效不得硬编码 requiresRestart:true')
})

await checkAsync('更新失败但回装旧版成功：application=failed、updated=false、restored=true（不是成功）', async () => {
  const manager = updateManager({
    from: '1.0.0', to: '1.1.0', step: 'install',
    result: { application: 'failed', changed: false, stage: 'install', error: { code: 'operation-error', diagnostic: 'EPERM 文件被占用' } },
    restore: { application: 'restart-required', changed: true, stage: 'install' }
  })
  const updater = createSelfUpdater({ fetchImpl: npmFetch('1.1.0'), current: '1.0.0', manager, cacheMs: 0, logger: { warn() {} } })
  const result = await updater.apply()
  assert.equal(result.ok, false)
  assert.equal(result.application, 'failed', '回装成功不是更新成功')
  assert.equal(result.updated, false)
  assert.equal(result.restored, true)
  assert.equal(result.restoreApplication, 'restart-required')
  assert.equal(result.requiresRestart, false, '回装成功不要求重启到新版本')
  assert.equal(result.code, 'operation-error', '失败原因要透传')
})

await checkAsync('更新失败且回装也失败：restoreFailed=true 必须如实标出', async () => {
  const manager = updateManager({
    from: '1.0.0', to: '1.1.0', step: 'install',
    result: { application: 'failed', changed: false, error: { code: 'operation-error', diagnostic: 'boom' } },
    restore: { application: 'failed', changed: false, error: { code: 'operation-error', diagnostic: 'restore boom' } }
  })
  const updater = createSelfUpdater({ fetchImpl: npmFetch('1.1.0'), current: '1.0.0', manager, cacheMs: 0, logger: { warn() {} } })
  const result = await updater.apply()
  assert.equal(result.ok, false)
  assert.equal(result.application, 'failed')
  assert.equal(result.restored, false)
  assert.equal(result.restoreFailed, true, '旧版已被移除且没回来，必须醒目告知')
})

await checkAsync('宿主报 application:"cancelled" 时 ok 仍为 true（用户自己取消要走「已取消」文案）', async () => {
  const manager = updateManager({ from: '1.0.0', to: '1.1.0', step: 'install', result: { application: 'cancelled', changed: false } })
  const updater = createSelfUpdater({ fetchImpl: npmFetch('1.1.0'), current: '1.0.0', manager, cacheMs: 0, logger: { warn() {} } })
  const result = await updater.apply()
  assert.equal(result.application, 'cancelled')
  assert.equal(result.ok, true, 'cancelled 必须放行，否则「已取消」文案不可达')
})

await checkAsync('宿主失败带 diagnostic 而无 message ⇒ 顶层 code 与 diagnostic 都要透传', async () => {
  const manager = updateManager({
    from: '1.0.0', to: '1.1.0', step: 'check',
    result: { application: 'failed', changed: false, error: { code: 'operation-error', diagnostic: 'ERR_PNPM_EPERM: operation not permitted' } }
  })
  const updater = createSelfUpdater({ fetchImpl: npmFetch('1.1.0'), current: '1.0.0', manager, cacheMs: 0, logger: { warn() {} } })
  const result = await updater.apply()
  assert.equal(result.ok, false)
  assert.equal(result.code, 'operation-error', '顶层必须透传宿主的 code，否则报成 internal')
  assert.equal(result.error.code, 'operation-error')
  assert.equal(result.error.diagnostic, 'ERR_PNPM_EPERM: operation not permitted')
})

await checkAsync('宿主回空结果（{}）⇒ 不能算 applied（与 index.js 一致，不谎报成功）', async () => {
  const manager = updateManager({})
  const updater = createSelfUpdater({ fetchImpl: npmFetch('1.1.0'), current: '1.0.0', manager, cacheMs: 0, logger: { warn() {} } })
  const result = await updater.apply()
  assert.equal(result.ok, false, '宿主没给任何字段 ⇒ 不能算成功')
  assert.equal(result.application, 'failed')
})

await checkAsync('pendingBuilds 非空 ⇒ 放行（与 sendChangeResult 同一条规则，批准构建脚本那条路）', async () => {
  const manager = updateManager({
    from: '1.0.0', to: '1.1.0', step: 'install',
    result: { application: 'failed', changed: false, error: { code: 'operation-error', message: 'Ignored build scripts' }, pendingBuilds: ['cloudflared', 42, null, ''] }
  })
  const updater = createSelfUpdater({ fetchImpl: npmFetch('1.1.0'), current: '1.0.0', manager, cacheMs: 0, logger: { warn() {} } })
  const result = await updater.apply()
  assert.equal(result.ok, true, 'pendingBuilds 非空是「只差批准」，不是失败到底')
  assert.deepEqual(result.pendingBuilds, ['cloudflared'], '非字符串/空串要过滤')
})

await checkAsync('带 approvedBuilds 重试：批准名单要传给 updateBundle', async () => {
  const manager = updateManager(SUCCESS_OUTCOME)
  const updater = createSelfUpdater({ fetchImpl: npmFetch('1.1.0'), current: '1.0.0', manager, cacheMs: 0, logger: { warn() {} } })
  const result = await updater.apply({ approvedBuilds: ['esbuild', 7, ''] })
  assert.equal(result.ok, true)
  assert.deepEqual(manager.calls[0].options.approvedBuilds, ['esbuild'])
})

await checkAsync('managerOf 抛错 ⇒ 折成 manager-unavailable，不许把异常冒出 apply()', async () => {
  const updater = createSelfUpdater({
    fetchImpl: npmFetch('1.1.0'),
    current: '1.0.0',
    managerOf: () => { throw new Error('managerOf boom') },
    cacheMs: 0,
    logger: { warn() {} }
  })
  const result = await updater.apply()
  assert.equal(result.ok, false)
  assert.equal(result.code, 'manager-unavailable')
  assert.match(result.message, /managerOf boom/, '要把真实原因带出来，而不是一句「内部出错」')
})

await checkAsync('旧宿主没有 updateBundle ⇒ 明确报「宿主过旧」，不再退回本地 tgz 安装', async () => {
  const fetchImpl = npmFetch('1.1.0')
  const manager = { installBundle: async () => { throw new Error('不该调用 installBundle') } }
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.0', manager, cacheMs: 0, logger: { warn() {} } })
  const result = await updater.apply()
  assert.equal(result.ok, false)
  assert.equal(result.code, 'manager-unavailable')
  assert.match(result.message, /过旧|updateBundle/)
})

// ── 6. check()：npm 公开版本是权威源（N5.1 staged 时间差）────────────────
console.log('\n[6] check()：npm 公开版本是权威源')

await checkAsync('npm 报 1.1.0、GitHub 报 1.2.0 ⇒ 以 npm 为准（暂存窗口不谎报更新）', async () => {
  const fetchImpl = fakeFetch([
    ['registry.npmmirror.com', jsonResponse({ name: 'deepseek-harness-market', version: '1.1.0' })],
    ['api.github.com', jsonResponse({ tag_name: 'v1.2.0', assets: [{ name: 'deepseek-harness-market-1.2.0.tgz', digest: 'sha256:' + 'a'.repeat(64), size: 10 }] })],
    ['data.jsdelivr.com', jsonResponse({ versions: [{ version: '1.2.0' }] })],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.0', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, true)
  assert.equal(result.latest, '1.1.0', 'npm 公开版本才是可安装的目标')
  assert.equal(result.channel, 'npm-registry')
  assert.equal(result.updateAvailable, true)
  assert.equal(result.installable, true, 'npm 源不需要 sha256/tarball 也可安装')
  assert.equal(fetchImpl.calls.some((url) => url.includes('api.github.com')), false, 'npm 已给答案就不该再问 GitHub')
})

await checkAsync('npm 已是最新 ⇒ updateAvailable=false，即使 GitHub 有更高 tag', async () => {
  const fetchImpl = fakeFetch([
    ['registry.npmmirror.com', jsonResponse({ name: 'deepseek-harness-market', version: '1.1.0' })],
    ['api.github.com', jsonResponse({ tag_name: 'v1.2.0' })],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.1.0', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, true)
  assert.equal(result.updateAvailable, false, 'npm 还没公开 v1.2.0，就不能亮更新按钮')
  assert.equal(result.channel, 'npm-registry')
})

await checkAsync('npm 源不可达时回落 GitHub/jsDelivr（检测通道不单点）', async () => {
  const fetchImpl = fakeFetch([
    ['registry.npmmirror.com', { ok: false, status: 503, text: async () => '' }],
    ['registry.npmjs.org', { ok: false, status: 503, text: async () => '' }],
    ['data.jsdelivr.com', jsonResponse({ versions: [{ version: '1.1.0' }] })],
    ['releases/index.json', jsonResponse(REPO_INDEX('1.1.0'))],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.0', logger: { warn() {} } })
  const result = await updater.check({ force: true })
  assert.equal(result.ok, true)
  assert.equal(result.latest, '1.1.0')
  assert.equal(result.channel, 'jsdelivr-tags')
})

// ── 7. 自更新通道（stable / beta / dev）─────────────────────────────────
console.log('\n[7] check/apply 通道：stable / beta / dev')

check('buildSources 按通道给出源列表：dev 不含 GitHub 分支源，beta 以 npm-beta 打头', () => {
  assert.deepEqual(buildSources({ channel: 'dev' }).map((s) => s.id), ['npm-dev'])
  assert.equal(buildSources({ channel: 'beta' })[0].id, 'npm-beta')
  assert.equal(buildSources({ channel: 'stable' })[0].id, 'npm-registry')
  assert.equal(buildSources()[0].id, 'npm-registry')
})

await checkAsync('beta 通道：npm dist-tags 端点有 beta 更新时优先采用，且不需要 GitHub sha256', async () => {
  const fetchImpl = fakeFetch([
    ['/-/package/deepseek-harness-market/dist-tags', jsonResponse({ latest: '1.2.0', beta: '1.3.0-beta.2' })],
    ['api.github.com', jsonResponse({ tag_name: 'v9.9.9' })],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.3.0-beta.1', logger: { warn() {} } })
  const result = await updater.check({ force: true, channel: 'beta' })
  assert.equal(result.ok, true)
  assert.equal(result.latest, '1.3.0-beta.2')
  assert.equal(result.updateAvailable, true)
  assert.equal(result.installable, true)
  assert.equal(result.channel, 'npm-beta')
  assert.equal(result.releaseChannel, 'beta')
  assert.equal(fetchImpl.calls.some((url) => url.includes('api.github.com')), false)
})

await checkAsync('beta 通道：npm beta 无更新时回退 GitHub/标签源', async () => {
  const fetchImpl = fakeFetch([
    ['dist-tags', jsonResponse({ latest: '1.2.0', beta: '1.2.1-beta.1' })],
    ['data.jsdelivr.com', jsonResponse({ versions: [{ version: '1.2.5' }] })],
    ['releases/index.json', jsonResponse(REPO_INDEX('1.2.5'))],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.2.1-beta.1', logger: { warn() {} } })
  const result = await updater.check({ force: true, channel: 'beta' })
  assert.equal(result.ok, true)
  assert.equal(result.latest, '1.2.5')
  assert.equal(result.updateAvailable, true)
  assert.equal(result.channel, 'jsdelivr-tags')
  assert.equal(result.installable, true)
})

await checkAsync('dev 通道：npm 无 dev tag 时如实报无更新/不可用，不查也不装 GitHub 分支', async () => {
  const fetchImpl = fakeFetch([
    ['dist-tags', jsonResponse({ latest: '1.2.0' })],
    ['api.github.com', jsonResponse({ tag_name: 'v9.9.9' })],
  ])
  const manager = updateManager(SUCCESS_OUTCOME)
  const updater = createSelfUpdater({ fetchImpl, current: '1.2.0', manager, logger: { warn() {} } })
  const result = await updater.check({ force: true, channel: 'dev' })
  assert.equal(result.ok, true)
  assert.equal(result.updateAvailable, false)
  assert.equal(result.installable, false)
  assert.equal(result.channel, 'npm-dev')
  assert.equal(fetchImpl.calls.some((url) => url.includes('api.github.com') || url.includes('jsdelivr')), false)
  const applied = await updater.apply({ channel: 'dev' })
  assert.equal(applied.application, 'up-to-date')
  assert.equal(manager.calls.length, 0)
})

await checkAsync('apply({ channel }) 透传通道给内部 check，并把完整预发布版本号传给 updateBundle', async () => {
  const fetchImpl = fakeFetch([
    ['dist-tags', jsonResponse({ beta: '1.4.0-beta.3' })],
  ])
  const manager = updateManager({ from: '1.4.0-beta.1', to: '1.4.0-beta.3', step: 'install', result: { application: 'restart-required', changed: true } })
  const updater = createSelfUpdater({ fetchImpl, current: '1.4.0-beta.1', manager, logger: { warn() {} } })
  const result = await updater.apply({ channel: 'beta' })
  assert.equal(result.ok, true)
  assert.equal(result.to, '1.4.0-beta.3')
  assert.equal(manager.calls.length, 1)
  assert.equal(manager.calls[0].version, '1.4.0-beta.3', '版本参数必须是完整预发布版本号，不能截断成 1.4.0')
})

await checkAsync('缓存按通道隔离：同一 updater 先查 stable 再查 beta 不复用错缓存', async () => {
  const fetchImpl = fakeFetch([
    ['/latest', jsonResponse({ version: '1.1.0' })],
    ['dist-tags', jsonResponse({ beta: '1.2.0-beta.1' })],
  ])
  const updater = createSelfUpdater({ fetchImpl, current: '1.0.0', cacheMs: 600000, logger: { warn() {} } })
  const stable = await updater.check({})
  const beta = await updater.check({ channel: 'beta' })
  assert.equal(stable.latest, '1.1.0')
  assert.equal(beta.latest, '1.2.0-beta.1')
})

// ── 汇总 ────────────────────────────────────────────────────────────
console.log('')
if (failures.length > 0) {
  console.log(`自更新通道回归：${passed}/${passed + failures.length} 通过，${failures.length} 失败`)
  for (const failure of failures) console.log(`  失败：${failure.name}`)
  process.exit(1)
}
console.log(`自更新通道回归：${passed}/${passed} 全通过`)
