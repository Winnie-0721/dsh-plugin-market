import { parseRepoIdentity } from '../../plugin-market/lib/catalog.js'

const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/
const SEMVER_EXACT = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/
const PATH_SEG = /^[A-Za-z0-9._@+-]+$/

function validSemver(v) { return typeof v === 'string' && SEMVER_EXACT.test(v.replace(/^v/, '')) }
function cleanPkgPath(p) {
  if (typeof p !== 'string' || !p.trim()) return undefined
  const segs = p.replace(/^\/+|\/+$/g, '').split('/')
  return segs.every((s) => s !== '.' && s !== '..' && PATH_SEG.test(s)) ? segs.join('/') : undefined
}
function validTimestamp(v) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e11
}

function canonicalRepoUrl(repo) {
  // format:1 git source.url 必须是规范 https URL、至少两段路径、不带 .git/#/?（与官方 gitUrl 校验器一致）
  const u = new URL('https://' + repo.host + '/' + repo.owner + '/' + repo.repo)
  const s = u.href.replace(/\/+$/, '')
  return /\.git$/i.test(s) ? s.slice(0, -4) : s
}

export function toFormat1Plugin(item, opts = {}) {
  const publishTimes = opts.publishTimes && typeof opts.publishTimes === 'object' ? opts.publishTimes : Object.create(null)
  const repo = item.repo && typeof item.repo.repoKey === 'string' ? item.repo : parseRepoIdentity(item.url || item.repo || '')
  const name = typeof item.npm === 'string' && item.npm ? item.npm.toLowerCase() : ''
  // format:1 顶层 name 必须是 npm 合法包名；纯 git 条目若不知道包名，除非显式给出 packageName 否则跳过（不拿 owner/name 冒充包名）。
  const pkgName = item.packageName && NPM_NAME.test(String(item.packageName).toLowerCase()) ? String(item.packageName).toLowerCase() : name
  if (!pkgName || pkgName.length > 214 || !NPM_NAME.test(pkgName)) {
    return { ok: false, skip: 'no-package-name' }
  }
  const versionRaw = typeof item.version === 'string' ? item.version.replace(/^v/, '') : ''
  if (!validSemver(versionRaw)) return { ok: false, skip: 'no-exact-semver' }

  // source 构造
  let source = null
  const commit = typeof item.commit === 'string' ? item.commit.toLowerCase() : (repo?.commit || null)
  // 规则：只有显式要求 git 优先（opts.preferGit）且存在完整 commit 时才用 git；有精确 npm 包名且非纯 git 时默认 npm
  if (opts.preferGit === true && commit && /^[0-9a-f]{40}$/.test(commit) && repo) {
    const path = item.path || repo.path
    const cleanPath = cleanPkgPath(path || '')
    if (path && !cleanPath) return { ok: false, skip: 'invalid-package-subdir' }
    source = { type: 'git', url: canonicalRepoUrl(repo), commit, ...(cleanPath ? { path: cleanPath } : {}) }
  } else if (item.npm || !repo) {
    // npm 条目（要求有明确 npm 包名，不能用 git-only 目录条目猜 npm 名）
    if (typeof item.npm === 'string' && item.npm.toLowerCase() === pkgName) source = { type: 'npm' }
    else return { ok: false, skip: 'unverifiable-npm-package' }
  } else {
    // 只有 git url 而没有 npm 字段的条目：必须钉完整 commit 才能转 git source
    if (!commit || !/^[0-9a-f]{40}$/.test(commit)) return { ok: false, skip: 'unpinned-git-commit' }
    const path = item.path || repo.path
    const cleanPath = cleanPkgPath(path || '')
    if (path && !cleanPath) return { ok: false, skip: 'invalid-package-subdir' }
    if (!pkgName) return { ok: false, skip: 'no-package-name' }
    source = { type: 'git', url: canonicalRepoUrl(repo), commit, ...(cleanPath ? { path: cleanPath } : {}) }
  }

  // 发布时间戳：只取真实来源，不补造
  const tsKey = (source.type === 'npm' ? 'npm:' + pkgName + '@' + versionRaw : 'git:' + source.url + '@' + source.commit)
  const tsFromMap = publishTimes[tsKey] !== undefined ? publishTimes[tsKey] : publishTimes[pkgName + '@' + versionRaw]
  const tsCandidate = tsFromMap !== undefined ? tsFromMap : item.publishTimestamp
  if (!validTimestamp(tsCandidate)) return { ok: false, skip: 'missing-publish-timestamp' }

  const entry = {
    name: pkgName,
    versions: [{
      version: versionRaw,
      publishTimestamp: tsCandidate,
      source,
      engines: typeof item.enginesDsh === 'string' && item.enginesDsh && !item.enginesDsh.startsWith('workspace:') ? { dsh: item.enginesDsh } : (item.engines && typeof item.engines.dsh === 'string' ? { dsh: item.engines.dsh } : {})
    }]
  }
  if (typeof item.title === 'string' && item.title.trim()) entry.title = item.title
  if (item.description) {
    const d = typeof item.description === 'string' ? { en: item.description, zh: item.description } : item.description
    if (typeof d.en === 'string' && d.en.trim()) {
      const out = { en: d.en }
      if (typeof d.zh === 'string' && d.zh.trim()) out.zh = d.zh
      entry.description = out
    }
  }
  if (item.author && typeof item.author === 'string' && item.author.trim()) entry.author = item.author
  if (item.owner && typeof item.owner === 'string' && !entry.author && opts.ownerAsAuthor !== false) entry.author = String(item.owner)
  const home = item.page || (pkgName ? 'https://www.npmjs.com/package/' + pkgName : null)
  if (home && typeof home === 'string' && /^https?:\/\//i.test(home)) { try { entry.homepage = new URL(home).href } catch {} }
  if (repo) {
    const repoUrl = canonicalRepoUrl(repo)
    entry.repository = { url: repoUrl, ... (item.path || repo.path ? (cleanPkgPath(item.path || repo.path) ? { directory: cleanPkgPath(item.path || repo.path) } : {}) : {}) }
  }
  // icon: 官方要求 https 或同源相对路径，不带查询参数（raw.githubusercontent 带 ?v= 会被拒——规范化去掉 ? 只允许 https 无 query）
  if (typeof item.icon === 'string' && item.icon.startsWith('https://')) {
    try { const u = new URL(item.icon); u.search = ''; u.hash = ''; if (!u.username) entry.icon = u.href } catch {}
  }
  const catId = typeof item.category === 'string' ? item.category : null
  const catAllowed = catId !== null && catId !== '' && opts.declaredCategories.includes(catId)
  if (catAllowed) entry.metadata = { category: catId, keywords: [], labels: [] }
  return { ok: true, entry, pkgName }
}

/**
 * 批量构建 format:1 文档（同名包去重合并多版本，按 SemVer 倒序或简单字典序后由官方 validator 排序）。
 */
export function buildFormat1Index(items, options = {}) {
  const limit = Number.isSafeInteger(options.limit) && options.limit > 0 ? options.limit : items.length
  const declaredCategories = options.categories && typeof options.categories === 'object' ? Object.keys(options.categories) : []
  const metadata = {
    categories: options.categories && typeof options.categories === 'object' ? options.categories : {},
    labels: {},
    sortKeys: {} // 不声明 stars/downloads 作为 sortKeys 除非用户显式传 options.sortKeys，避免把热度当默认质量背书
  }
  if (options.sortKeys && typeof options.sortKeys === 'object') metadata.sortKeys = options.sortKeys
  const byName = new Map()
  const skipped = Object.create(null)
  let scanned = 0
  const maxConverted = Number.isSafeInteger(options.maxConverted) && options.maxConverted > 0 ? options.maxConverted : Infinity
  for (const item of Array.isArray(items) ? items : []) {
    if (scanned >= limit) break
    if (byName.size >= maxConverted) break
    // 保守只收显式带 npm 字段或 packageName 的包名，绝不拿 owner/name 冒充 npm 包名
    scanned += 1
    const r = toFormat1Plugin(item, { ...options, declaredCategories })
    if (!r.ok) { skipped[r.skip] = (skipped[r.skip] || 0) + 1; continue }
    const existing = byName.get(r.pkgName)
    if (!existing) byName.set(r.pkgName, { ...r.entry, versions: [r.entry.versions[0]] })
    else if (!existing.versions.some((v) => v.version === r.entry.versions[0].version)) existing.versions.push(r.entry.versions[0])
  }
  const title = options.title || { en: 'DSH Community Plugins', zh: 'DSH 社区插件市场' }
  return {
    document: { format: 1, title, ...(options.description ? { description: options.description } : {}), metadata, plugins: [...byName.values()] },
    stats: { inputScanned: scanned, convertedPlugins: byName.size, skippedByReason: skipped }
  }
}