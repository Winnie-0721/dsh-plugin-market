import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { planMigration, migrate } from '../scripts/migrate-npm-sources.mjs'

const root = mkdtempSync(join(tmpdir(), 'dsh-tgz-test-'))
const read = file => readFileSync(join(root, file), 'utf8')
const write = (file, data) => writeFileSync(join(root, file), data)
try {
  const name = '@test/example'
  const url = 'https://registry.npmjs.org/@test/example/-/example-1.0.0.tgz'
  const dependencies = { [name]: url, local: 'link:../demo', other: 'https://example.org/p.tgz', regular: '^2.0.0' }
  const pkg = JSON.stringify({ dependencies })
  const integrity = 'sha512-' + 'a'.repeat(86) + '=='
  const lock = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      '@test/example':
        specifier: ${url}
        version: ${url}(peer@1.0.1)
packages:
  '@test/example@${url}':
    resolution: {integrity: ${integrity}, tarball: ${url}}
    version: 1.0.0
snapshots:
  '@test/example@${url}(peer@1.0.1)':
    dependencies: {}
`
  mkdirSync(join(root, 'node_modules', name), { recursive: true })
  const installed = version => write('node_modules/' + name + '/package.json', JSON.stringify({ name, version, dsh: { bundle: {} } }))
  write('package.json', pkg)
  write('pnpm-lock.yaml', lock)
  installed('2.0.0')
  assert.deepEqual(planMigration(root).changes, [])
  installed('1.0.0')
  assert.deepEqual(planMigration(root).changes, ['@test/example@1.0.0'])
  assert.equal(read('package.json'), pkg)
  write('package.json.lock', '1234')
  assert.throws(() => migrate(root), { code: 'EEXIST' })
  assert.equal(read('package.json.lock'), '1234')
  unlinkSync(join(root, 'package.json.lock'))
  write('pnpm-lock.yaml', lock.replace(integrity, ''))
  assert.throws(() => migrate(root), /Unsupported lockfile/)
  assert.equal(read('package.json'), pkg)
  write('pnpm-lock.yaml', lock)
  const { backup } = migrate(root)
  assert.equal(readFileSync(join(backup, 'package.json'), 'utf8'), pkg)
  assert.equal(readFileSync(join(backup, 'pnpm-lock.yaml'), 'utf8'), lock)
  assert.deepEqual(JSON.parse(read('package.json')).dependencies, { ...dependencies, [name]: '1.0.0' })
  const migrated = read('pnpm-lock.yaml')
  assert.ok(migrated.includes(integrity) && !migrated.includes(url))
  assert.ok(migrated.includes("'@test/example@1.0.0(peer@1.0.1)':"))
  assert.deepEqual(migrate(root).changes, [])
} finally {
  rmSync(root, { recursive: true, force: true })
}
console.log('npm source migration preview, lock, integrity, backup and idempotence passed')
