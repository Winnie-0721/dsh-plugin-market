import { mkdir, readFile as fsReadFile, rename as fsRename, unlink as fsUnlink, writeFile as fsWriteFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

export const SNOOZE_SCHEMA_VERSION = 1
export const SNOOZE_MAX_RULES = 200
export const SNOOZE_MAX_IDENTITY = 214
export const SNOOZE_MAX_VERSION = 64

function cleanIdentity(value) {
  if (typeof value !== 'string') return null
  const t = value.trim()
  if (!t || t.length > SNOOZE_MAX_IDENTITY) return null
  // 禁止控制字符与空白，避免日志/界面注入
  if (/[\u0000-\u001f\s]/.test(t)) return null
  return t.toLowerCase()
}

function parseGitIdentity(value) {
  let s = value.trim()
    .replace(/^[^@/\s]+@(?=(?:git\+|https?:|ssh:|git:|github:|gitlab:|bitbucket:))/i, '')
    .replace(/^(?:github|gitlab|bitbucket):/i, (m) => m.replace(':', '').toLowerCase() + '.com/')
    .replace(/^git\+/i, '').replace(/^ssh:\/\//i, '')
    .replace(/^git@([^/:]+):/i, '$1/').replace(/^(?:https?:\/\/|git:\/\/)/i, '')
  const m = /^([a-z0-9.-]+\.[a-z]{2,}|localhost(?::\d+)?)\/([^/\s#?]+)\/([^/\s#?]+)(.*)$/i.exec(s)
  if (!m) return null
  const host = m[1].toLowerCase()
  const ownerRepo = (m[2] + '/' + m[3].replace(/\.git$/i, '')).toLowerCase()
  const tail = m[4] || ''
  const pathMatch = /(?:^|[#?&])path:([^&#?]+)/i.exec(tail) || /(?:^|\/)tree\/[^/]+\/(.+)$/i.exec(tail.split('#').join('/'))
  const rawPath = pathMatch ? pathMatch[1].split('#')[0].split('?')[0] : ''
  const cleanPath = rawPath.replace(/^\/+|\/+$/g, '').toLowerCase()
  if (cleanPath !== '' && !/\s/.test(cleanPath)) {
    const outPath = 'git:' + host + '/' + ownerRepo + '#' + cleanPath
    return outPath.length <= SNOOZE_MAX_IDENTITY ? outPath : null
  }
  const out = 'git:' + host + '/' + ownerRepo
  return out.length <= SNOOZE_MAX_IDENTITY ? out : null
}

function cleanVersion(value) {
  if (typeof value !== 'string') return null
  const t = value.trim().replace(/^v/i, '')
  if (!t || t.length > SNOOZE_MAX_VERSION) return null
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(t) ? t : null
}

/** 从目录 join 结果推导可信 packageIdentity（同身份绑定，与来源挂钩） */
export function packageIdentityOf(bundle) {
  if (bundle === null || typeof bundle !== 'object') return null
  const name = typeof bundle.name === 'string' ? bundle.name.trim().toLowerCase() : ''
  if (bundle.update === 'registry' || (bundle.npm && name === String(bundle.npm).toLowerCase())) {
    return name ? 'npm:' + name : null
  }
  // 对 git 来源：优先用目录 join 出的可信 repo 键（catalogId/updateSpec 或 source），没有则退回包名键但绑定 update 类型
  if (bundle.update === 'git') {
    // 身份绑定 host + owner/repo + 子目录 path（不含可变 commit）：同仓库不同子插件绝不串用暂缓规则。
    // 优先用已安装来源（宿主回读 source），其次目录 url/spec。
    const candidates = [bundle.catalogUrl, bundle.source, bundle.url, bundle.updateSpec, bundle.spec]
      .filter((v) => typeof v === 'string' && v !== '')
    for (const candidate of candidates) {
      const parsed = parseGitIdentity(candidate)
      if (parsed !== null) return parsed
    }
    return name ? 'gitpkg:' + name : null
  }
  return name ? 'npm:' + name : null
}

function normalizeItems(rawItems) {
  const out = []
  const seen = Object.create(null)
  if (!Array.isArray(rawItems)) return out
  for (const r of rawItems) {
    if (r === null || typeof r !== 'object') continue
    const id = cleanIdentity(r.packageIdentity)
    const v = cleanVersion(r.targetVersion)
    if (id === null || v === null) continue
    const key = id + '@' + v
    if (seen[key]) continue
    seen[key] = true
    out.push({
      packageIdentity: id,
      targetVersion: v,
      snoozedAt: typeof r.snoozedAt === 'number' && Number.isFinite(r.snoozedAt) ? r.snoozedAt : 0
    })
  }
  return out.slice(0, SNOOZE_MAX_RULES)
}

/** 纯函数校验与规范化（导出供测试） */
export function normalizeSnoozeFile(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, value: { schemaVersion: SNOOZE_SCHEMA_VERSION, items: [] }, warning: 'corrupt' }
  if (raw.schemaVersion !== SNOOZE_SCHEMA_VERSION) return { ok: false, value: { schemaVersion: SNOOZE_SCHEMA_VERSION, items: [] }, warning: 'unsupported-schema' }
  if (!Array.isArray(raw.items) || raw.items.length > SNOOZE_MAX_RULES * 4) {
    return { ok: false, value: { schemaVersion: SNOOZE_SCHEMA_VERSION, items: [] }, warning: 'corrupt' }
  }
  const normalized = normalizeItems(raw.items)
  return { ok: true, value: { schemaVersion: SNOOZE_SCHEMA_VERSION, items: normalized }, warning: raw.items.length !== normalized.length ? 'pruned-invalid' : undefined }
}

/** 纯函数规则变更：ops = { add?: [{packageIdentity, targetVersion}], remove?: [...keys], pruneInvalidFor?: [{packageIdentity, targetVersion}] } */
export function applySnoozeOps(currentItems, ops, now = Date.now()) {
  const map = Object.create(null)
  for (const it of normalizeItems(currentItems)) map[it.packageIdentity + '@' + it.targetVersion] = it
  const req = ops && typeof ops === 'object' ? ops : {}
  if (Array.isArray(req.remove)) {
    for (const k of req.remove) {
      if (typeof k === 'string' && Object.prototype.hasOwnProperty.call(map, k)) delete map[k]
    }
  }
  if (Array.isArray(req.add)) {
    for (const a of req.add) {
      const id = cleanIdentity(a?.packageIdentity)
      const v = cleanVersion(a?.targetVersion)
      if (id === null || v === null) return { ok: false, code: 'invalid-rule', message: '暂缓规则的身份或版本格式不合法。' }
      const key = id + '@' + v
      if (!Object.prototype.hasOwnProperty.call(map, key)) {
        if (Object.keys(map).length >= SNOOZE_MAX_RULES) return { ok: false, code: 'limit-exceeded', message: '暂缓列表已达上限（' + SNOOZE_MAX_RULES + ' 条），请先恢复部分条目。' }
        map[key] = { packageIdentity: id, targetVersion: v, snoozedAt: now }
      }
    }
  }
  const items = Object.keys(map).map((k) => map[k]).sort((a, b) => b.snoozedAt - a.snoozedAt || a.packageIdentity.localeCompare(b.packageIdentity))
  return { ok: true, items }
}

/** 某条 bundle 是否被暂缓：仅当 packageIdentity 匹配且 latest 版本等于被暂缓的 targetVersion。 */
export function isSnoozed(snoozeDoc, bundle, catalogVersion) {
  const id = packageIdentityOf(bundle)
  const latest = cleanVersion(catalogVersion)
  if (id === null || latest === null) return false
  const items = Array.isArray(snoozeDoc?.items) ? snoozeDoc.items : []
  for (const it of items) {
    if (it.packageIdentity === id && it.targetVersion === latest) return true
  }
  return false
}

/** 查找已失效规则：目标版本已不再是最新（旧版本已发布新版）或该包已卸载/不再有更新。 */
export function findStaleRules(snoozeDoc, bundlesWithCatalog) {
  const items = Array.isArray(snoozeDoc?.items) ? snoozeDoc.items : []
  const activePairs = Object.create(null)
  for (const b of Array.isArray(bundlesWithCatalog) ? bundlesWithCatalog : []) {
    const id = packageIdentityOf(b)
    const v = cleanVersion(b.latest)
    if (id !== null && v !== null) activePairs[id + '@' + v] = true
  }
  return items.filter((it) => !activePairs[it.packageIdentity + '@' + it.targetVersion]).map((it) => it.packageIdentity + '@' + it.targetVersion)
}

export function createSnoozeStore(options = {}) {
  const filePath = options.filePath || join(options.profileDir, 'market-update-snooze.json')
  const readFileImpl = options.readFile || fsReadFile
  const writeFileImpl = options.writeFile || fsWriteFile
  const renameImpl = options.renameFile || fsRename
  const now = options.now || Date.now
  let tmpSeq = 0
  let lastWarning = null

  async function readDisk() {
    try {
      const text = await readFileImpl(filePath, 'utf8')
      const parsed = normalizeSnoozeFile(JSON.parse(text))
      lastWarning = parsed.warning || null
      return parsed.value
    } catch (error) {
      // 文件不存在 = 正常首次启动，不报损坏；JSON 解析失败 = 损坏，安全退化并给提示。
      if (error && error.code === 'ENOENT') { lastWarning = null; return { schemaVersion: SNOOZE_SCHEMA_VERSION, items: [] } }
      lastWarning = 'corrupt'
      return { schemaVersion: SNOOZE_SCHEMA_VERSION, items: [] }
    }
  }

  async function writeAtomic(doc) {
    await mkdir(dirname(filePath), { recursive: true })
    const tmpPath = join(dirname(filePath), '.' + basename(filePath) + '.' + process.pid + '.' + (++tmpSeq) + '.tmp')
    try {
      await writeFileImpl(tmpPath, JSON.stringify(doc, null, 2) + '\n', 'utf8')
      for (let attempt = 0; ; attempt += 1) {
        try { await renameImpl(tmpPath, filePath); break }
        catch (error) {
          const code = error && error.code
          const retryable = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
          if (!retryable || attempt >= 5) throw error
          await new Promise((r) => setTimeout(r, 15 * Math.pow(2, attempt)))
        }
      }
    } catch (error) {
      try { await fsUnlink(tmpPath) } catch {}
      throw error
    }
  }

  let queue = Promise.resolve()
  function runExclusive(fn) {
    const p = queue.then(fn, fn)
    queue = p.then(() => undefined, () => undefined)
    return p
  }

  return {
    filePath,
    read() { return runExclusive(() => readDisk()) },
    warning() { return lastWarning },
    update(ops) {
      return runExclusive(async () => {
        const current = await readDisk()
        const next = applySnoozeOps(current.items, ops, now)
        if (next.ok !== true) return next
        const doc = { schemaVersion: SNOOZE_SCHEMA_VERSION, items: next.items }
        await writeAtomic(doc)
        lastWarning = null
        return { ok: true, value: doc }
      })
    }
  }
}