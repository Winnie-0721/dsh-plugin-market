import { parseRepoIdentity, sameRepoIdentity } from './catalog.js'

export const MANIFEST_SCHEMA_VERSION = 1
export const MANIFEST_MAX_PACKAGES = 1000
const PKG_RE = /^(@[a-z0-9][a-z0-9._~-]{0,60}\/)?[a-z0-9][a-z0-9._~-]{0,120}$/
const VER_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/

function cleanName(value) {
  if (typeof value !== 'string') return null
  const t = value.trim().toLowerCase()
  return PKG_RE.test(t) ? t : null
}
function cleanVersion(value) {
  if (typeof value !== 'string') return null
  const t = value.trim().replace(/^v/i, '')
  return t.length <= 64 && VER_RE.test(t) ? t : null
}

const PUBLIC_GIT_HOSTS = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org'])

export function classifyPortableSource(bundle) {
  const name = cleanName(bundle?.name)
  if (!name) return { portable: false, source: null, reason: 'unknown' }
  const raw = typeof bundle?.source === 'string' ? bundle.source.trim() : ''
  // 宿主可能返回 <包名>@<依赖描述>，要先剥去包名再判断 file:、link:、Git 等来源。
  const prefixed = raw.toLowerCase().startsWith(name + '@')
  const spec = prefixed ? raw.slice(name.length + 1) : raw
  const unavailable = { portable: false, source: null, reason: 'unknown-form' }
  if (/^(file|link):/i.test(spec)) return { ...unavailable, reason: 'local-path' }
  if (/^(?:[a-z]:[\\/]|[\\/])/i.test(spec)) return { ...unavailable, reason: 'absolute-path' }
  if (/^(?:git\+|https?:|ssh:|git:|github:|gitlab:|bitbucket:|git@)/i.test(spec)) {
    if (spec.includes('?') || /:\/\/[^/#]*@/.test(spec)) return { ...unavailable, reason: 'credentials-or-query' }
    const repo = parseRepoIdentity(spec)
    if (!repo || !PUBLIC_GIT_HOSTS.has(repo.host)) return { ...unavailable, reason: 'private-git-host' }
    const safePart = (part) => /^[a-z0-9_~.-]+$/i.test(part) && part !== '.' && part !== '..'
    if (![repo.owner, repo.repo, ...(repo.path ? repo.path.split('/') : [])].every(safePart)) return unavailable
    const ref = [repo.commit, repo.path && 'path:' + repo.path].filter(Boolean).join('&')
    const url = 'https://' + repo.host + '/' + repo.owner + '/' + repo.repo
    return { portable: true, source: { kind: 'git', value: url + (ref ? '#' + ref : '') } }
  }
  if (raw === name || ((prefixed || bundle.update === 'registry') && !/[:\/\\@?#]/.test(spec))) {
    return { portable: true, source: { kind: 'npm', value: name } }
  }
  return unavailable
}

/** 从 listBundles 的投影生成清单文档（纯函数） */
export function buildManifest(bundles, dshVersion, now = new Date().toISOString()) {
  const pkgs = []
  const seen = new Set()
  for (const b of Array.isArray(bundles) ? bundles : []) {
    if (!b || b.installed !== true) continue
    // 只列第三方 profile 包：排除内置 installation/官方可选包（除非 profile 自己装了），以及市场自身
    if (b.official === true || b.market === true) continue
    if (b.availability && b.availability !== 'profile') continue
    const name = cleanName(b.name)
    if (name === null || seen.has(name)) continue
    seen.add(name)
    const ver = cleanVersion(b.version) || null
    const ps = classifyPortableSource(b)
    pkgs.push({ name, version: ver, portable: ps.portable, source: ps.source, enabled: b.enabled !== false })
  }
  pkgs.sort((a, b) => a.name.localeCompare(b.name))
  return { schemaVersion: MANIFEST_SCHEMA_VERSION, kind: 'dsh-market-manifest', exportedAt: now, dshVersion: dshVersion || null, packages: pkgs.slice(0, MANIFEST_MAX_PACKAGES) }
}

/** 校验导入的 JSON（对象或字符串）是否合法 schema；返回规范化文档或拒绝原因 */
export function parseManifestInput(input) {
  let doc = input
  if (typeof input === 'string') {
    if (input.length > 256 * 1024) return { ok: false, code: 'too-large', message: '清单超过 256 KiB 上限。' }
    try { doc = JSON.parse(input) } catch { return { ok: false, code: 'invalid-json', message: '不是合法的 JSON 文件内容。' } }
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, code: 'invalid-schema', message: '清单必须是 JSON 对象。' }
  if (doc.schemaVersion !== MANIFEST_SCHEMA_VERSION || doc.kind !== 'dsh-market-manifest') {
    return { ok: false, code: 'unsupported-schema', message: '不支持的清单 schemaVersion（当前仅支持 schemaVersion=' + MANIFEST_SCHEMA_VERSION + '）。' }
  }
  if (!Array.isArray(doc.packages)) return { ok: false, code: 'invalid-schema', message: '清单缺少 packages 数组。' }
  if (doc.packages.length > MANIFEST_MAX_PACKAGES) return { ok: false, code: 'too-large', message: '清单包数超过上限（' + MANIFEST_MAX_PACKAGES + '）。' }
  const cleaned = []
  const seen = new Set()
  const duplicates = []
  for (const raw of doc.packages) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, code: 'invalid-entry', message: '清单包含非对象条目。' }
    const name = cleanName(raw.name)
    const version = raw.version === null || raw.version === undefined ? null : cleanVersion(String(raw.version))
    if (name === null || (raw.version !== null && raw.version !== undefined && version === null)) {
      return { ok: false, code: 'invalid-entry', message: '清单包含非法的包名或版本号。' }
    }
    if (seen.has(name)) { duplicates.push(name); continue }
    seen.add(name)
    let src = null
    let portable = raw.portable === true
    if (portable) {
      const s = raw.source
      if (s !== null && typeof s === 'object' && (s.kind === 'npm' || s.kind === 'git') && typeof s.value === 'string') {
        if (s.kind === 'npm' && cleanName(s.value) === name) src = { kind: 'npm', value: name }
        else if (s.kind === 'git' && /^https:\/\//i.test(s.value)) {
          src = classifyPortableSource({ name, source: s.value }).source
        }
      }
      if (src === null) portable = false // 自称可移植但来源不合法 → 降级为不可移植，不信任
    }
    cleaned.push({ name, version, portable, source: src, enabled: raw.enabled !== false })
  }
  return { ok: true, manifest: { schemaVersion: MANIFEST_SCHEMA_VERSION, packages: cleaned }, duplicates }
}

export function compareManifest(manifest, currentBundles, catalogItems, catalogAvailable = true) {
  const curList = Array.isArray(currentBundles) ? currentBundles : []
  const byName = new Map()
  for (const b of curList) {
    if (b?.installed === true && typeof b.name === 'string') byName.set(b.name.toLowerCase(), b)
  }
  const cats = Array.isArray(catalogItems) ? catalogItems : []
  const result = {
    alreadyInstalled: [],
    versionDifferent: [],
    missingCatalogMatched: [],
    missingUnknown: [],
    sourceConflict: [],
    unportable: [],
    summary: { total: manifest.packages.length, alreadyInstalled: 0, versionDifferent: 0, missingCatalogMatched: 0, missingUnknown: 0, sourceConflict: 0, unportable: 0 }
  }
  for (const item of manifest.packages) {
    if (!item.portable) {
      result.unportable.push({ name: item.name, version: item.version, reason: '该条目导出时已标不可移植（本地路径/私有源），请单独处理' })
      continue
    }
    const cur = byName.get(item.name)
    if (cur) {
      const actual = classifyPortableSource(cur).source
      const expected = item.source
      const sameSource = actual && expected && actual.kind === expected.kind && (actual.kind === 'npm'
        ? actual.value === expected.value
        : sameRepoIdentity(parseRepoIdentity(actual.value), parseRepoIdentity(expected.value)))
      if (!sameSource) {
        result.sourceConflict.push({ name: item.name, installedVersion: cur.version || null, reason: actual ? '同名已装插件的来源不同' : '无法核实同名已装插件的来源' })
        continue
      }
      const itemVer = item.version
      const curVer = cur.version || null
      if (itemVer !== null && curVer !== null && itemVer.replace(/^v/i, '') === curVer.replace(/^v/i, '')) {
        result.alreadyInstalled.push({ name: item.name, version: curVer })
      } else {
        result.versionDifferent.push({ name: item.name, installedVersion: curVer, manifestVersion: itemVer })
      }
      continue
    }
    // 未安装：必须在当前可信目录里有可信匹配才能给出恢复线索
    if (!catalogAvailable) {
      result.missingUnknown.push({ name: item.name, version: item.version, reason: '社区目录当前不可用，无法核实是否为目录内插件' })
      continue
    }
    let matched = null
    if (item.source && item.source.kind === 'npm') {
      matched = cats.find((it) => it.npm && String(it.npm).toLowerCase() === item.source.value.toLowerCase() && it.spec)
    } else if (item.source && item.source.kind === 'git') {
      const wantRepo = parseRepoIdentity(item.source.value)
      matched = cats.find((it) => it.spec && sameRepoIdentity(parseRepoIdentity(it.url), wantRepo))
    }
    if (matched) {
      result.missingCatalogMatched.push({ name: item.name, catalogId: matched.id, manifestVersion: item.version, catalogVersion: matched.version || null, installSpec: matched.spec })
    } else {
      result.missingUnknown.push({ name: item.name, version: item.version, reason: '未安装，且当前可信目录中没有匹配的包身份（不自动从任意 URL 拉取）' })
    }
  }
  for (const k of ['alreadyInstalled', 'versionDifferent', 'missingCatalogMatched', 'missingUnknown', 'sourceConflict', 'unportable']) result.summary[k] = result[k].length
  return result
}