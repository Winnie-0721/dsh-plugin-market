/** P1-1 版本核验分级（classifyVersionGap）的离线回归。 */
import assert from 'node:assert/strict'
import { classifyVersionGap, verifyActivation } from '../plugin-market/lib/index.js'

let passed = 0
function check(name, fn) { fn(); passed += 1; console.log('  ✓ ' + name) }

check('降级：装后版本低于装前版本 ⇒ downgrade', () => {
  assert.equal(classifyVersionGap('0.62.0', '1.2.3', '0.63.0'), 'downgrade')
})
check('镜像/观察期延迟：装后 ≥ 装前但 < 目标 ⇒ mirror-lag', () => {
  assert.equal(classifyVersionGap('1.2.2', '1.2.3', '1.2.1'), 'mirror-lag')
})
check('装到比目标更新 ⇒ newer-than-expected；等于目标 ⇒ null', () => {
  assert.equal(classifyVersionGap('1.3.0', '1.2.3', '1.2.0'), 'newer-than-expected')
  assert.equal(classifyVersionGap('1.2.3', '1.2.3', '1.2.0'), null)
})

check('verifyActivation 保留 version-mismatch reason 并附带 versionIssue', () => {
  const before = new Map([['demo', { name: 'demo', version: '0.63.0', enabled: true }]])
  const after = new Map([['demo', { name: 'demo', version: '0.62.0', enabled: true }]])
  const res = verifyActivation({ application: 'restart-required', before, after, candidates: ['demo'], expectedVersion: '1.2.3' })
  assert.equal(res.versionMatches, false)
  assert.equal(res.versionIssue, 'downgrade')
  assert.ok(res.reasons.includes('version-mismatch'))
  assert.ok(res.reasons.includes('downgrade-detected'))
})

console.log('版本核验分级回归：' + passed + '/' + passed + ' 全通过')