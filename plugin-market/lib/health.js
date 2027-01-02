import { mkdir, readFile as fsReadFile, rename as fsRename, unlink as fsUnlink, writeFile as fsWriteFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

export const SUMMARY_SCHEMA_VERSION = 1
export const SUMMARY_MAX_ITEMS = 50
export const SUMMARY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

const PKG_NAME_RE = /^(@[a-z0-9][a-z0-9._~-]{0,60}\/)?[a-z0-9][a-z0-9._~-]{0,120}$/
const CODE_RE = /^[a-z][a-z0-9-]{0,40}$/
const KINDS = new Set(['install', 'update', 'remove', 'toggle', 'self-update'])

export function sanitizePackageName(value) {
  if (typeof value !== 'string') return null
  const t = value.trim().toLowerCase()
  // 拒绝路径分隔符（除 scope 的一个 /）、盘符、URL、@scope 以外的 @ 版本后缀
  if (!PKG_NAME_RE.test(t)) return null
  return t
}

function sanitizeCode(value) {
  if (typeof value !== 'string') return 'unknown'
  const t = value.trim().toLowerCase()
  return CODE_RE.test(t) ? t : 'unknown'
}

function sanitizeVersion(value) {
  if (typeof value !== 'string') return null
  const t = value.trim().replace(/^v/i, '')
  if (!t || t.length > 40) return null
  return /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(t) ? t : null
}

/** 单条摘要清洗：任何非法字段直接丢弃该条，绝不把未清洗字符串写盘 */
export function cleanSummaryEntry(raw, now = Date.now()) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (typeof raw.at !== 'number' || !Number.isFinite(raw.at) || raw.at > now + 60000 || now - raw.at > SUMMARY_MAX_AGE_MS) return null
  const kind = typeof raw.kind === 'string' && KINDS.has(raw.kind) ? raw.kind : null
  const pkg = sanitizePackageName(raw.packageName)
  if (kind === null || pkg === null) return null
  return {
    at: Math.floor(raw.at),
    kind,
    packageName: pkg,
    version: sanitizeVersion(raw.version),
    code: sanitizeCode(raw.code)
  }
}

export function normalizeSummaryDoc(raw, now = Date.now()) {
  if (raw === null || typeof raw !== 'object' || !Array.isArray(raw.items) || raw.schemaVersion !== SUMMARY_SCHEMA_VERSION) {
    return { value: { schemaVersion: SUMMARY_SCHEMA_VERSION, items: [] }, warning: 'corrupt' }
  }
  if (raw.items.length > SUMMARY_MAX_ITEMS * 4) return { value: { schemaVersion: SUMMARY_SCHEMA_VERSION, items: [] }, warning: 'corrupt' }
  const out = []
  const seen = new Set()
  for (const item of raw.items) {
    const c = cleanSummaryEntry(item, now)
    if (c === null) continue
    const key = c.at + ':' + c.kind + ':' + c.packageName
    if (seen.has(key)) continue
    seen.add(key)
    out.push(c)
  }
  out.sort((a, b) => b.at - a.at)
  const trimmed = out.slice(0, SUMMARY_MAX_ITEMS)
  return { value: { schemaVersion: SUMMARY_SCHEMA_VERSION, items: trimmed }, warning: trimmed.length !== raw.items.length ? 'filtered' : undefined }
}

export function createOpSummaryStore(options = {}) {
  const filePath = options.filePath || join(options.profileDir, 'market-op-summary.json')
  const readFileImpl = options.readFile || fsReadFile
  const writeFileImpl = options.writeFile || fsWriteFile
  const renameImpl = options.renameFile || fsRename
  const now = options.now || Date.now
  let tmpSeq = 0
  let lastWarning = null
  let queue = Promise.resolve()

  async function readDisk() {
    try {
      const text = await readFileImpl(filePath, 'utf8')
      const r = normalizeSummaryDoc(JSON.parse(text), now())
      lastWarning = r.warning || null
      return r.value
    } catch (error) {
      if (error && error.code === 'ENOENT') { lastWarning = null; return { schemaVersion: SUMMARY_SCHEMA_VERSION, items: [] } }
      lastWarning = 'corrupt'
      return { schemaVersion: SUMMARY_SCHEMA_VERSION, items: [] }
    }
  }
  async function writeAtomic(doc) {
    await mkdir(dirname(filePath), { recursive: true })
    const tmp = join(dirname(filePath), '.' + basename(filePath) + '.' + process.pid + '.' + (++tmpSeq) + '.tmp')
    try {
      await writeFileImpl(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8')
      for (let a = 0; ; a += 1) {
        try { await renameImpl(tmp, filePath); break }
        catch (e) {
          const retryable = e && (e.code === 'EPERM' || e.code === 'EBUSY' || e.code === 'EACCES')
          if (!retryable || a >= 4) throw e
          await new Promise((r) => setTimeout(r, 15 * (a + 1)))
        }
      }
    } catch (e) {
      try { await fsUnlink(tmp) } catch {}
      throw e
    }
  }
  function run(fn) {
    const p = queue.then(fn, fn)
    queue = p.then(() => undefined, () => undefined)
    return p
  }
  return {
    filePath,
    read() { return run(() => readDisk()) },
    warning() { return lastWarning },
    record(entry) {
      return run(async () => {
        const clean = cleanSummaryEntry({ ...entry, at: now() }, now())
        // 非法包名/类型直接不记，不抛异常影响主流程
        if (clean === null) return { ok: false }
        const cur = await readDisk()
        const items = [clean, ...cur.items].slice(0, SUMMARY_MAX_ITEMS)
        const doc = { schemaVersion: SUMMARY_SCHEMA_VERSION, items }
        try { await writeAtomic(doc) } catch { return { ok: false } }
        return { ok: true }
      })
    }
  }
}

export function evaluateHealth(input = {}) {
  const findings = []
  const bundles = Array.isArray(input.bundles) ? input.bundles : []
  const plugins = Array.isArray(input.plugins) ? input.plugins : []
  const pendingNames = Array.isArray(input.pendingRestart) ? input.pendingRestart : []
  // 1) 宿主读取失败 / pluginManager 不可用：绝不显示全绿，如实给 unknown/warn 提示
  if (input.managerAvailable === false || input.bundlesError === true) {
    findings.push({
      code: input.managerAvailable === false ? 'manager-unavailable' : 'bundles-read-failed',
      severity: 'warn',
      package: null,
      evidence: input.managerAvailable === false ? '宿主 pluginManager 服务不可用' : '读取宿主已安装 bundle 列表失败',
      suggestion: '重启 DSH 后重试；或在终端运行 dsh plugin list 核实宿主状态。',
      fixableHere: false
    })
  }
  if (input.pluginsError === true) {
    findings.push({
      code: 'plugins-read-failed', severity: 'warn', package: null,
      evidence: '未能读取宿主的插件运行状态',
      suggestion: '稍后重新体检，或在官方插件页核对组件运行状态。',
      fixableHere: false
    })
  }
  const incomplete = input.managerAvailable === false || input.bundlesError === true || input.pluginsError === true
  const byEntry = Object.create(null)
  for (const p of plugins) {
    if (p && typeof p.entryId === 'string') {
      const k = p.entryId.toLowerCase()
      byEntry[k] = (byEntry[k] || 0) + 1 // 统计数量：>1 表示重名冲突
    }
  }
  const pluginById = Object.create(null)
  for (const p of plugins) {
    if (p && typeof p.entryId === 'string' && byEntry[p.entryId.toLowerCase()] === 1) pluginById[p.entryId.toLowerCase()] = p
  }

  const installedVersions = new Map()
  for (const b of bundles) {
    if (!b || typeof b !== 'object') continue
    // 官方受保护/非 profile 包且没有错误 → 不列为故障
    const official = b.official === true || (b.availability && b.availability !== 'profile')
    const name = typeof b.name === 'string' ? b.name : ''
    const isPending = pendingNames.some((n) => String(n).toLowerCase() === name.toLowerCase())
    if (b.error || (b.availability && b.availability === 'missing' && b.installed !== false) || (b.installed === true && b.availability === 'missing')) {
      findings.push({
        code: 'bundle-load-error',
        severity: 'error',
        package: name || null,
        evidence: (b.error && (b.error.diagnostic || b.error.code || b.error.message)) || 'bundle 标记已安装但文件缺失（availability=missing）',
        suggestion: '在官方「插件」管理页查看该包错误；必要时重装或移除该插件。市场不会自动修复。',
        fixableHere: false
      })
      continue
    }
    if (official) continue // 停用与官方受保护的正常状态不列为故障
    if (b.installed === false) continue
    // 加载失败的 row（fiberPhase === 'failed'）
    const failedRows = (Array.isArray(b.rows) ? b.rows : []).filter((r) => r && r.entryId && pluginById[r.entryId.toLowerCase()]?.fiberPhase === 'failed')
    if (failedRows.length > 0) {
      findings.push({
        code: 'plugin-fiber-failed',
        severity: 'error',
        package: name || null,
        evidence: failedRows.map((r) => r.rowId || r.moduleName || 'row').join(', ') + ' 处于 failed 状态',
        suggestion: '打开官方插件详情查看报错日志，或重启 DSH 观察是否恢复。',
        fixableHere: false
      })
      continue
    }
    if (name && b.installed === true) installedVersions.set(name.toLowerCase(), sanitizeVersion(b.version))
    // 保存启用（enabled=true）但运行状态不一致：非待重启且 bundle 的行均未运行
    if (!incomplete && b.enabled === true && b.readOnlyReason !== 'management-required' && !isPending && Array.isArray(b.rows) && b.rows.length > 0) {
      const activeCount = b.rows.filter((r) => {
        if (!r || !r.entryId) return false
        const p = pluginById[r.entryId.toLowerCase()]
        return p && (p.fiberPhase === 'active' || p.fiberPhase === null)
      }).length
      if (activeCount === 0) {
        findings.push({
          code: 'enabled-but-not-running',
          severity: 'warn',
          package: name || null,
          evidence: '配置为启用，但对应运行条目均未处于 active（可能未挂载或被覆盖）',
          suggestion: '先检查是否需要重启；若已重启仍如此，请在官方插件页核对组件启用状态。',
          fixableHere: false
        })
      }
    }
    if (b.updateBlocked === 'source-mismatch' || b.updateBlocked === 'source-unknown') {
      // 只在确有目录更新候选但来源未证实时作为 info 提醒（不打扰无更新插件）
      findings.push({
        code: 'update-source-unverified',
        severity: 'info',
        package: name || null,
        evidence: '已装来源与目录条目身份未能互相印证（updateBlocked=' + b.updateBlocked + '）',
        suggestion: '如需更新该插件，请到官方插件页核实安装来源后再操作。',
        fixableHere: false
      })
    }
  }
  if (pendingNames.length > 0) {
    findings.push({
      code: 'pending-restart',
      severity: 'info',
      package: null,
      evidence: '有 ' + pendingNames.length + ' 项改动待重启 DSH 后生效：' + pendingNames.slice(0, 5).join(', '),
      suggestion: '在方便的时候重启 DSH 使改动生效。',
      fixableHere: false
    })
  }
  if (input.catalog && input.catalog.available === false) {
    findings.push({ code: 'catalog-unavailable', severity: 'info', package: null, evidence: '社区目录暂不可用（离线或源失败）', suggestion: '恢复网络后刷新目录；这不代表已安装插件有故障。', fixableHere: false })
  } else if (input.catalog && input.catalog.stale === true) {
    findings.push({ code: 'catalog-stale', severity: 'info', package: null, evidence: '目录缓存已过期或后台刷新失败', suggestion: '点「刷新目录」拉取最新版本列表。', fixableHere: false })
  }
  // 摘要按时间倒序。历史事件保留在「近期操作」，体检仅核对每个当前包的最近一次安装或更新。
  // 宿主已报告加载失败的包在上面单独列出，避免同一故障重复计数。
  const checked = new Set()
  for (const op of Array.isArray(input.recentOps) ? input.recentOps.slice(0, 20) : []) {
    if (!op || !['install', 'update', 'remove'].includes(op.kind)) continue
    const name = sanitizePackageName(op.packageName)
    if (!installedVersions.has(name) || checked.has(name)) continue
    checked.add(name)
    const current = installedVersions.get(name)
    if (op.kind === 'remove' || (current && current === sanitizeVersion(op.version))) continue
    if (op.code === 'restore-failed') {
      findings.push({ code: 'restore-failed', severity: 'error', package: name, evidence: '最近一次更新失败，自动恢复旧版本也失败', suggestion: '请在「插件 → 我的」核对当前版本和运行状态，确认仍有异常后再处理。', fixableHere: false })
    } else if (op.code === 'version-mismatch') {
      findings.push({ code: 'update-unverified', severity: 'warn', package: name, evidence: '安装或更新后的版本回读与目标版本不符', suggestion: '在「插件 → 我的」核对实际安装版本。', fixableHere: false })
    }
  }
  return {
    checkedAt: input.checkedAt || new Date().toISOString(),
    profile: input.profile || null,
    hostVersion: input.hostVersion || null,
    sources: ['pluginManager.listBundles', 'pluginManager.listPlugins', 'catalog-cache', 'market-op-summary'],
    // 读取失败时 verdict 绝不给 healthy
    verdict: incomplete ? 'unknown' : findings.some((f) => f.severity === 'error') ? 'issues' : (findings.some((f) => f.severity === 'warn') ? 'warnings' : 'ok'),
    findings
  }
}