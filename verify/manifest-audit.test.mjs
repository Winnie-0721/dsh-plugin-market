/** P2-2 宿主共享依赖静态体检回归（纯函数 manifest-audit.js）。 */
import assert from 'node:assert/strict'
import { auditBundleManifest, DEFAULT_HOST_SHARED_DEPENDENCIES } from '../plugin-market/lib/manifest-audit.js'

let passed = 0
const failures = []
function check(name, fn) {
  try { fn(); passed += 1; console.log(`  ✓ ${name}`) }
  catch (error) { failures.push({ name, message: error.message }); console.log(`  ✗ ${name}\n      ${error.message}`) }
}

console.log('\n[1] manifest-audit 静态体检')
check('导出默认宿主共享依赖列表常量，包含 cordis/dsh-llm/dsh-tools/dsh-session/dsh-agent/schemastery', () => {
  assert.ok(Array.isArray(DEFAULT_HOST_SHARED_DEPENDENCIES))
  for (const pkg of ['@deepseek-ai/cordis', '@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-session', '@deepseek-ai/dsh-agent', '@deepseek-ai/schemastery']) {
    assert.ok(DEFAULT_HOST_SHARED_DEPENDENCIES.includes(pkg), pkg)
  }
})
check('非 dsh bundle（无 dsh 字段）不报警；普通 npm 依赖也不报警', () => {
  assert.deepEqual(auditBundleManifest({ name: 'x', dependencies: { '@deepseek-ai/cordis': '^4.0.0' } }), [])
  assert.deepEqual(auditBundleManifest(null), [])
  assert.deepEqual(auditBundleManifest({ name: 'x', dsh: { bundle: { patch: './cordis.patch.yml' } }, dependencies: { lodash: '^4.0.0' } }), [])
})
check('dsh.bundle 内把共享包放 dependencies ⇒ 返回规范 warning（措辞只陈述声明、建议 peerDependencies）', () => {
  const warnings = auditBundleManifest({
    name: 'demo',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
    dependencies: { '@deepseek-ai/cordis': '^4.0.0', '@deepseek-ai/dsh-llm': '^0.4.0', lodash: '^4.0.0' },
    peerDependencies: { '@deepseek-ai/dsh-tools': '^0.4.0' }
  })
  assert.equal(warnings.length, 2)
  assert.deepEqual(warnings.map((w) => w.pkg), ['@deepseek-ai/cordis', '@deepseek-ai/dsh-llm'])
  for (const w of warnings) {
    assert.equal(w.code, 'host-shared-in-dependencies')
    assert.equal(w.field, 'dependencies')
    assert.equal(w.basis, 'manifest-declaration')
    assert.match(w.message, /peerDependencies/)
    assert.doesNotMatch(w.message, /崩溃|crash/i)
  }
})
check('只有 dsh 字段（无 dsh.bundle）的 bundle 也识别为 dsh bundle', () => {
  const warnings = auditBundleManifest({ dsh: { client: {} }, dependencies: { '@deepseek-ai/schemastery': '^3.0.0' } })
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0].pkg, '@deepseek-ai/schemastery')
})
check('支持 options.overrides 覆盖默认共享依赖列表；纯函数不改输入对象', () => {
  const pkg = { dsh: {}, dependencies: { '@deepseek-ai/cordis': '1.0.0', '@custom/host-runtime': '2.0.0' } }
  const before = JSON.stringify(pkg)
  const warnings = auditBundleManifest(pkg, { overrides: ['@custom/host-runtime'] })
  assert.deepEqual(warnings.map((w) => w.pkg), ['@custom/host-runtime'])
  assert.equal(JSON.stringify(pkg), before)
})

if (failures.length > 0) {
  console.log(`\nmanifest-audit：${passed}/${passed + failures.length} 通过`)
  process.exit(1)
}
console.log(`\nmanifest-audit：${passed}/${passed} 全通过`)