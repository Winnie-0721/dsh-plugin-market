import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listenLocal } from './lib/listen-local.mjs'

const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)))
const tmp = mkdtempSync(join(tmpdir(), 'market-cli-'))
const link = join(tmp, 'linked market')
try {
  symlinkSync(root, link, process.platform === 'win32' ? 'junction' : 'dir')
  const env = { ...process.env }
  delete env.GITHUB_REF_NAME
  delete env.INPUT_DIST_TAG
  for (const dir of [root, link]) {
    for (const [script, args, expected] of [
      ['preflight', [], /preflight 通过/],
      ['resolve-dist-tag', ['v1.5.0'], /^latest$/],
      ['resolve-dist-tag', ['v1.5.1-rc.1'], /^beta$/]
    ]) {
      const child = spawnSync(process.execPath, [join(dir, 'scripts', script + '.mjs'), ...args], { env, encoding: 'utf8' })
      assert.equal(child.status, 0, child.stderr)
      assert.match(child.stdout.trim(), expected)
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

const fake = new EventEmitter()
const ports = [5061, 5060, 54321]
fake.listen = () => queueMicrotask(() => fake.emit('listening'))
fake.address = () => ({ port: ports[0] })
fake.close = (done) => { ports.shift(); done() }
assert.equal(await listenLocal(fake), 54321)
fake.listen = () => queueMicrotask(() => fake.emit('error', new Error('listen failed')))
await assert.rejects(listenLocal(fake), /listen failed/)
