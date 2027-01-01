/**
 * 脱敏（P0-2）、npm dist-tag 分流（P0-3）与打包 preflight（P1-2）的离线回归。
 */
import assert from 'node:assert/strict'
import { homedir, tmpdir } from 'node:os'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { redact, createRedactedRing, diagnosticDigest } from '../plugin-market/lib/redact.js'
import { resolveDistTag } from '../scripts/resolve-dist-tag.mjs'
import { runPreflight } from '../scripts/preflight.mjs'

let passed = 0
const failures = []
function check(name, fn) {
  try { fn(); passed += 1; console.log(`  ✓ ${name}`) }
  catch (e) { failures.push({ name, message: e.message }); console.log(`  ✗ ${name}\n      ${e.message}`) }
}

console.log('\n[1] 统一脱敏 redact / 环形缓冲')

check('URL 内嵌账号密码与 token 前缀全部打码', () => {
  const out = redact('fetch https://user:supersecret@registry.example.com/pkg failed, token=npm_abcdefghijklmnopqrstuv')
  assert.ok(!out.includes('supersecret'))
  assert.ok(!out.includes('npm_abcdefghijklmnopqrstuv'))
  assert.ok(out.includes('https://***@registry.example.com'))
})

check('Bearer、apiKey、password 键值打码', () => {
  const sample = 'Authorization: Bearer abcdefgh12345678; apiKey=my-secret-key-999; password=hunter2'
  const out = redact(sample)
  assert.ok(!out.includes('abcdefgh12345678'))
  assert.ok(!out.includes('my-secret-key-999'))
  assert.ok(!out.includes('hunter2'))
})

check('本机用户目录替换为 ~ 且不误伤相似前缀目录', () => {
  const home = homedir()
  const winHome = home.replace(/\//g, '\\')
  const out = redact(`error at ${home}/.dsh/x and at ${winHome}\\.dsh\\y and ${home}-other/keep`)
  assert.ok(out.includes('~/.dsh/x'), `应替换为 ~，实际 ${out}`)
  assert.ok(out.includes(`${winHome.split(/[\\/]/).pop()}`) || out.includes('~'), `反斜杠路径也应替换，实际 ${out}`)
  assert.ok(!out.includes(winHome + '\\.dsh'), `完整 Windows home 不应残留：${out}`)
  assert.ok(out.includes(`${home}-other/keep`), '相似前缀目录不得被替换')
})

check('控制字符与换行被清除，伪造日志行失效', () => {
  const out = redact('normal line\n✓ forged success line\r\u0000extra')
  assert.ok(!/[\u0000-\u001f\u007f]/.test(out))
})

check('超 600 字符截断；环形缓冲不超限且 tail 正确、入缓冲已脱敏', () => {
  assert.ok(redact('x'.repeat(2000)).length <= 600)
  const ring = createRedactedRing({ size: 5 })
  for (let i = 0; i < 12; i += 1) ring.push(`line ${i} password=hunter${i}`)
  assert.equal(ring.lines().length, 5)
  assert.ok(!ring.lines().join(' ').includes('hunter'))
  assert.ok(ring.tail(2)[0].includes('line 10'))
})

check('diagnosticDigest 聚合后依然无凭据', () => {
  const text = diagnosticDigest({ error: 'https://a:b@host npm_' + 'x'.repeat(30), extra: homedir() })
  assert.ok(!text.includes('npm_xxxx'))
  assert.ok(!text.includes('://a:b@'))
})

console.log('\n[2] npm dist-tag 分流 resolveDistTag')
check('正式版 → latest；预发布 → beta；分支 → dev', () => {
  assert.equal(resolveDistTag('v1.5.0'), 'latest')
  assert.equal(resolveDistTag('v1.6.0-beta.1'), 'beta')
  assert.equal(resolveDistTag('v1.6.0-rc.2'), 'beta')
  assert.equal(resolveDistTag('main'), 'dev')
})
check('显式 override 白名单生效，非法 tag 抛错', () => {
  assert.equal(resolveDistTag('v1.5.0', 'next'), 'next')
  assert.throws(() => resolveDistTag('v1.5.0', 'evil-tag'))
})
check('publish-npm.yml 使用分流后的 --tag，且由 preflight 把关', () => {
  const wf = readFileSync('.github/workflows/publish-npm.yml', 'utf8')
  assert.match(wf, /npm stage publish --access public --tag \$\{\{ steps\.tag\.outputs\.dist_tag \}\}/)
  assert.match(wf, /node scripts\/preflight\.mjs/)
  const pack = readFileSync('.github/workflows/pack-release.yml', 'utf8')
  assert.match(pack, /node scripts\/preflight\.mjs/)
  assert.ok(!/workflow_call/.test(pack.split('\n').filter(l => !l.trim().startsWith('#')).join('\n')))
})

console.log('\n[3] 打包 preflight 检查')
check('当前仓库真实包通过 preflight，icon 契约齐全', () => {
  const r = runPreflight()
  assert.equal(r.ok, true, JSON.stringify(r.errors))
  const pkg = JSON.parse(readFileSync('plugin-market/package.json', 'utf8'))
  assert.equal(pkg.icon, 'icon.svg')
  assert.ok(pkg.files.includes('icon.svg'))
})

function makeFixture(overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dshpm-preflight-'))
  const pkgDir = join(root, 'plugin-market')
  mkdirSync(join(pkgDir, 'lib'), { recursive: true })
  mkdirSync(join(pkgDir, 'locale'), { recursive: true })
  const pkg = {
    name: 'demo-market', version: '1.0.0', main: 'lib/index.js', icon: 'icon.svg',
    dsh: { client: { platform: 'web' } },
    exports: { '.': './lib/index.js', './client': './lib/client.js', './package.json': './package.json', './icon': './icon.svg' },
    files: ['lib', 'locale', 'icon.svg', 'cordis.patch.yml'],
    ...overrides
  }
  writeFileSync(join(pkgDir, 'package.json'), JSON.stringify(pkg))
  writeFileSync(join(pkgDir, 'cordis.patch.yml'), '- insert:\n    - id: demo\n      name: ' + (overrides.patchName ?? 'demo-market') + '\n')
  writeFileSync(join(pkgDir, 'lib', 'client.js'), 'window.__ModuleLoader__.load({ id: "' + (overrides.clientId ?? 'demo-market') + '", factory() {} })')
  writeFileSync(join(pkgDir, 'icon.svg'), overrides.iconContent ?? '<svg xmlns="http://www.w3.org/2000/svg"/>')
  return { root, pkgDir }
}

function withFixture(overrides, fn) {
  const { root, pkgDir } = makeFixture(overrides)
  try { fn(pkgDir, root) } finally { rmSync(root, { recursive: true, force: true }) }
}

check('fixture 正常时通过；patch 包名不一致被拦', () => {
  withFixture({}, (pkgDir, root) => assert.equal(runPreflight({ pkgDir, root }).ok, true))
  withFixture({ patchName: 'wrong-name' }, (pkgDir, root) => {
    const r = runPreflight({ pkgDir, root })
    assert.equal(r.ok, false)
    assert.ok(r.errors.some((e) => /cordis\.patch\.yml name/.test(e)))
  })
})

check('client 模块 id 与包名不一致被拦', () => {
  withFixture({ clientId: 'old-name' }, (pkgDir, root) => {
    const r = runPreflight({ pkgDir, root })
    assert.equal(r.ok, false)
    assert.ok(r.errors.some((e) => /client\.js 模块 id/.test(e)))
  })
})

check('icon 超出 256 KiB 或不在 files 中被拦', () => {
  withFixture({ iconContent: 'x'.repeat(256 * 1024 + 1) }, (pkgDir, root) => {
    assert.ok(runPreflight({ pkgDir, root }).errors.some((e) => /256 KiB/.test(e)))
  })
  withFixture({ files: ['lib'] }, (pkgDir, root) => {
    assert.ok(runPreflight({ pkgDir, root }).errors.some((e) => /files 未包含 icon/.test(e)))
  })
})

console.log('')
if (failures.length > 0) {
  console.log(`脱敏/dist-tag/preflight 回归：${passed}/${passed + failures.length} 通过，${failures.length} 失败`)
  process.exit(1)
}
console.log(`脱敏/dist-tag/preflight 回归：${passed}/${passed} 全通过`)