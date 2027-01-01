/** Repair exact npm tarballs recorded by older market releases, without reinstalling packages.
 * node scripts/migrate-npm-sources.mjs <profile-directory> [--apply]
 */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const manifest = 'package.json'
const lockfile = 'pnpm-lock.yaml'

function replaceOnce(text, from, to) {
  const at = text.indexOf(from)
  if (at < 0 || text.indexOf(from, at + 1) >= 0) throw new Error('Unexpected or ambiguous pnpm lock entry. No changes made.')
  return text.slice(0, at) + to + text.slice(at + from.length)
}

// Only pnpm v9 single-importer locks with an exact SHA-512 resolution are supported.
// Preserve integrity, peer suffixes and every unrelated dependency byte for byte.
function convertLock(lock, name, url, version) {
  const newline = lock.includes('\r\n') ? '\r\n' : '\n'
  const quote = name.startsWith('@') ? "'" : ''
  const importer = '      ' + quote + name + quote + ':' + newline + '        specifier: ' + url + newline + '        version: ' + url
  const key = '  ' + quote + name + '@' + url
  const entry = key + quote + ':' + newline + '    resolution: {integrity: '
  const resolution = lock.split(entry)[1]?.split(newline)[0]
  const integrity = resolution?.split(',')[0]
  if (!/^lockfileVersion: '9\.0'\r?\n/.test(lock) || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity) ||
      lock.split(url).length !== 6 || resolution !== integrity + ', tarball: ' + url + '}') {
    throw new Error('Unsupported lockfile for ' + name + '. No changes made.')
  }
  lock = replaceOnce(lock, importer, importer.replaceAll(url, version))
  lock = replaceOnce(lock, entry + resolution + newline + '    version: ' + version + newline,
    entry.replace(url, version) + integrity + '}' + newline)
  return replaceOnce(lock, newline + key, newline + key.replace(url, version))
}

export function planMigration(dir) {
  const read = (file) => {
    const path = join(dir, file)
    if (!lstatSync(path).isFile()) throw new Error('Expected regular file ' + file)
    return readFileSync(path, 'utf8')
  }
  const original = { [manifest]: read(manifest), [lockfile]: read(lockfile) }
  const updated = { ...original }
  const pkg = JSON.parse(original[manifest])
  const changes = []
  for (const [name, url] of Object.entries(pkg.dependencies ?? {})) {
    if (!/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(name) ||
        name.startsWith('@deepseek-ai/') || typeof url !== 'string' ||
        !url.startsWith('https://registry.npmjs.org/' + name + '/-/')) continue
    const installed = JSON.parse(read(join('node_modules', name, manifest)))
    const version = installed.version
    if (installed.name !== name || !installed.dsh?.bundle || typeof version !== 'string' ||
        !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version) ||
        url !== 'https://registry.npmjs.org/' + name + '/-/' + name.split('/').pop() + '-' + version + '.tgz') continue
    updated[lockfile] = convertLock(updated[lockfile], name, url, version)
    updated[manifest] = replaceOnce(updated[manifest], JSON.stringify(url), JSON.stringify(version))
    changes.push(name + '@' + version)
  }
  return { original, updated, changes }
}

function writeAtomic(file, content) {
  const tmp = file + '.' + process.pid + '.tmp'
  writeFileSync(tmp, content, { flag: 'wx', mode: 0o600 })
  try { renameSync(tmp, file) } catch (error) { unlinkSync(tmp); throw error }
}

export function migrate(dir) {
  // Same exclusive lock and PID format as DSH's withFileLock(package.json).
  const guard = join(dir, manifest + '.lock')
  writeFileSync(guard, process.pid + '\n', { flag: 'wx', mode: 0o600 })
  try {
    const { original, updated, changes } = planMigration(dir)
    if (!changes.length) return { changes }
    const storage = join(dir, '.plugin-manager')
    mkdirSync(storage, { recursive: true })
    const backup = mkdtempSync(join(storage, 'market-backup-'))
    for (const file of [manifest, lockfile]) {
      writeFileSync(join(backup, file), original[file], { flag: 'wx', mode: 0o600 })
      if (readFileSync(join(dir, file), 'utf8') !== original[file]) throw new Error('Profile changed during migration')
    }
    writeAtomic(join(dir, lockfile), updated[lockfile])
    try {
      writeAtomic(join(dir, manifest), updated[manifest])
    } catch (error) {
      writeAtomic(join(dir, lockfile), original[lockfile])
      throw error
    }
    return { backup, changes }
  } finally {
    unlinkSync(guard)
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , dir, flag] = process.argv
  if (!dir || (flag && flag !== '--apply') || process.argv.length > 4) throw new Error('Expected <profile-directory> [--apply]')
  const apply = flag === '--apply'
  const { changes, backup } = apply ? migrate(dir) : planMigration(dir)
  console.log(apply ? 'Migrated' : 'Preview', changes)
  if (backup) console.log('Backup', backup)
}
