/**
 * deepseek-harness-market — HOST 半（Cordis function plugin）。
 *
 * 职责只有一个：把 https://awesome-dsh-plugin.com/plugins.json 这类目录源
 * 变成宿主 HTTP 上的一组只读/操作端点，并把宿主可选的 pluginManager 服务桥接出去。
 * 其中 `/self-update` 的 GET/POST 是市场**自身**的升级通道（见 self-update.js），
 * `/restart` 是重启助手（见 restart.js：分离等待再拉起，把「重启 DSH」变成真动作）。
 *
 * 为什么只注册一条 prefix 路由：宿主对 (kind, path) 的重复注册会 throw，
 * 而所有端点又在同一个前缀下——一条 prefix 路由 + 内部分发是唯一不会互相撞的写法。
 */

import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  changeResultOk,
  createRouteTable,
  pickQueryEnum,
  pickQueryFlag,
  pickQueryInt,
  pickQueryText,
  readJsonObject,
  requireOwnerPeer,
  requireSameOrigin,
  sendError,
  sendJson,
  CHANGE_APPLICATIONS
} from './http.js'
import {
  compareVersions,
  createCatalogCache,
  pinnedGitSpec,
  filterPlugins,
  joinBundles,
  joinInstalled,
  paginate,
  sortPlugins,
  resolveCatalogTarget,
  targetFingerprint,
  riskStatusOf,
  parseRepoIdentity,
  sameRepoIdentity,
  registrySourceName
} from './catalog.js'
import { createSelfUpdater, inferSelfUpdateChannel } from './self-update.js'
import { RESTART_EXIT_DELAY_MS, spawnRestartHelper } from './restart.js'
import { restartDecision, restartReachableFrom, trustedRestartRequest } from './restart-policy.js'
import { cleanHotDir, disposeAllHotMounts, hotMount, hotUnmount, isHotMounted, listHotMounts } from './hot-mount.js'
import { createInstallJobQueue } from './install-jobs.js'
import { readFileSync } from 'node:fs'
import { createMarketPrefs } from './market-prefs.js'
import { auditBundleManifest } from './manifest-audit.js'
import { redact } from './redact.js'
import { createSnoozeStore, isSnoozed, packageIdentityOf, findStaleRules } from './update-snooze.js'
import { createOpSummaryStore, evaluateHealth } from './health.js'
import { buildManifest, parseManifestInput, compareManifest } from './inventory-manifest.js'

const PLUGIN_NAME = 'deepseek-harness-market'
/**
 * 版本从包清单读，**不写死**：写死会在每次发布后与 package.json 漂移，页面与 /status 会跟着
 * 显示上一个版本（本仓库真的发生过一次，发布门禁为此加了一条检查）。读不到时退回 '0.0.0'，
 * 让漂移在界面上明显可见，而不是显示一个看起来合理的旧版本号。
 */
const PLUGIN_VERSION = (() => {
  try {
    return createRequire(import.meta.url)('../package.json').version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
})()
const ROUTE_PREFIX = '/plugin-market'
const SORT_VALUES = ['top', 'new', 'downloads', 'name', 'relevance']

/** 宿主把「这条由基础设施管理」表达成 ReadOnlyReason，映射到契约的 not-allowed。 */
const READ_ONLY_CODES = new Set(['management-required', 'unaddressable', 'not-removable'])

/** ManagementError 只有 code，没有面向用户的 message；这里补上「发生了什么」。
 *  用 Map 而不是对象字面量：错误码来自宿主/第三方，`__proto__`/`constructor` 这类键
 *  在对象上会走进 Object.prototype 拿到函数或对象，而契约要求 message 是字符串。 */
const MANAGEMENT_MESSAGE = new Map(Object.entries({
  'management-required': '当前进程没有插件管理权限。',
  unaddressable: '当前进程定位不到这个插件。',
  'unknown-plugin': '宿主不认识这个插件。',
  'invalid-spec': '安装地址的格式不对。',
  'ambiguous-install': '这个地址能匹配到多个包。',
  'not-bundle': '这不是一个可管理的 bundle。',
  'not-removable': '这个包不允许卸载。',
  'stop-profile': '需要先停掉当前 profile 才能改。',
  'bundle-in-use': '这个包正在被使用。',
  'stale-approval': '构建脚本的批准已经过期。',
  'incompatible-version': '这个版本与当前 DSH 不兼容。',
  'operation-error': '宿主执行这个操作时报错。',
  'unexpected-package': '实际安装出的包名或版本与目标不一致，已停止应用。'
}))

/**
 * 阶段 → 契约里的失败码（§1 错误码清单）。
 * 用途只有一个：当宿主回了一个**市场读不懂**的 application、而宿主自己又没带 error 时，
 * 市场要合成一条能解释的 error——按阶段选码，而不是全用 internal。
 * 用 Map 与上面的理由相同（阶段名可能来自外部，不能走原型链取值）。
 */
const STAGE_ERROR_CODE = new Map(Object.entries({
  install: 'install-failed',
  update: 'install-failed',
  remove: 'remove-failed',
  toggle: 'toggle-failed'
}))

/** 每个宿主错误码对应「现在怎么办」。 */
const MANAGEMENT_HINT = new Map(Object.entries({
  'management-required': '用 dsh plugin 命令行操作，或换一个允许管理的 profile。',
  unaddressable: '在启动了这个 profile 的终端里操作。',
  'unknown-plugin': '先点「刷新目录」，或确认包名拼写。',
  'invalid-spec': '改成目录页给出的 npm 包名或仓库地址。',
  'ambiguous-install': '换成更精确的包名重试。',
  'not-bundle': '只能管理 bundle 包；单插件请用 id 开关。',
  'not-removable': '它是宿主的一部分，只能停用，不能卸载。',
  'stop-profile': '关掉当前 DSH 进程后用 dsh plugin 操作。',
  'bundle-in-use': '关掉占用它的会话或进程，再重试。',
  'stale-approval': '重新点一次安装；市场里的批准确认条会重新出现，再点「允许并安装」即可。',
  'incompatible-version': '换一个与当前 DSH 兼容的版本。',
  'operation-error': '看宿主日志里的 pnpm 输出，修好原因后重试。',
  'unexpected-package': '检查当前配置的 registry 镜像是否返回了错误的包，或换回官方源重试。'
}))

function optionalText(value) {
  if (value === null || value === undefined) return null
  const result = String(value).trim()
  return result === '' ? null : result
}

function describe(error) {
  if (error === null || error === undefined) return '未知错误'
  const message = typeof error.message === 'string' && error.message !== '' ? error.message : String(error)
  return message.length > 200 ? `${message.slice(0, 200)}…` : message
}

/**
 * 从宿主 ChangeResult 里抽一句**用户照做得到**的失败原因（v1.4.1）。
 *
 * 为什么不能只把 `error.code` 抛给用户：宿主的 pnpm 失败多半是
 * `{ code: 'operation-error', kind: 'permission', diagnostic: '<整段 pnpm 输出>' }`——
 * 把 diagnostic 原样贴出来就是几百行 WARN/Progress，用户抓不到重点。
 *
 * 这里只做**分类 + 一句处置**，且必须与客户端已有的文案分类对齐
 * （`err.file-locked.*` 那三行已经在 client.js 里了，此处只负责把错误认出来）。
 */
function shortInstallError(result) {
  const error = result !== null && typeof result === 'object' ? result.error : null
  if (error === null || typeof error !== 'object') return ''
  const diagnostic = typeof error.diagnostic === 'string' ? error.diagnostic : ''
  const kind = optionalText(error.kind)
  // EPERM/EACCES/EBUSY：运行中的 DSH 占着插件文件，pnpm 换不了目录。
  // 真实案例（2026-11-18）：三个更新同时失败在 node_modules/dsh-ops/runtime 上。
  if (kind === 'permission' || /ERR_PNPM_EPERM|EPERM|EACCES|EBUSY|拒绝访问/i.test(diagnostic)) {
    return '插件文件被占用（EPERM）：pnpm 换不了目录。先完全退出 DSH 再重试；若仍失败，' +
      '说明该插件目录已损坏（只剩空目录、没有 package.json），需要先卸载再安装。'
  }
  // 构建脚本未批准：这不是失败，是等用户点一下。
  if (kind === 'build-blocked' || /ERR_PNPM_IGNORED_BUILDS|Ignored build scripts/i.test(diagnostic)) {
    return '这个包要执行构建脚本，需要你批准（不是失败）。'
  }
  // 网络/注册表：可重试。
  if (kind === 'network' || /ETIMEDOUT|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|network/i.test(diagnostic)) {
    return '下载失败（网络/注册表不可达），检查网络后重试。'
  }
  // 其它：只取宿主自带的 message，没有就给空串让调用方用通用句。
  return optionalText(error.message) ?? ''
}

function sameKey(a, b) {
  const left = optionalText(a)
  const right = optionalText(b)
  if (left === null || right === null) return false
  return left.toLowerCase() === right.toLowerCase()
}

function safeGet(ctx, name) {
  try {
    return typeof ctx?.get === 'function' ? ctx.get(name) : undefined
  } catch {
    return undefined
  }
}

/** inject 保证 webServer 存在；真缺了就抛错让宿主把 fiber 标成 FAILED，而不是静默不工作。 */
function resolveWebServer(ctx) {
  const service = safeGet(ctx, 'webServer') ?? ctx?.webServer
  if (service === null || service === undefined || typeof service.register !== 'function') {
    throw new Error(`${PLUGIN_NAME}: 找不到 webServer 服务，路由无法注册。`)
  }
  return service
}

function argvProfile() {
  const argv = Array.isArray(process.argv) ? process.argv : []
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--profile' && index + 1 < argv.length && !argv[index + 1].startsWith('-')) return argv[index + 1]
    if (typeof arg === 'string' && arg.startsWith('--profile=')) {
      const value = arg.slice('--profile='.length)
      if (value !== '') return value
    }
  }
  return null
}

/** 契约 §2.1：host.dsh 取值顺序 profileContext → DSH_VERSION → null。 */
function hostInfo(ctx) {
  const profileContext = safeGet(ctx, 'profileContext')
  return {
    dsh:
      optionalText(profileContext?.version) ??
      optionalText(profileContext?.dshVersion) ??
      optionalText(process.env.DSH_VERSION),
    node: process.version,
    platform: process.platform,
    profile: optionalText(profileContext?.name) ?? argvProfile() ?? optionalText(process.env.DSH_PROFILE)
  }
}

function profileName(ctx) {
  return hostInfo(ctx).profile ?? 'default'
}

/**
 * 这个 profile 的**目录**——热挂载必须知道包被装到了哪里。
 *
 * 取值顺序（前两个来自宿主，是权威的；后两个是本机的推断）：
 *   1. `profileContext.dir`：启动器/宿主直接给的 profile 目录（桌面壳会自己拥有 profile 目录
 *      的位置，这时 `<DSH_HOME>/profiles/<name>` 是错的）；
 *   2. `DSH_HOME/profiles/<name>`：普通 `dsh` 的约定；
 *   3. `~/.dsh/profiles/<name>`：DSH_HOME 没设时的默认 home。
 *
 * 三个都拿不到时返回 `null`，调用方**不猜**——热挂载会挂到错的目录上去，
 * 那比不挂更坏。
 */
function profileDirOf(ctx) {
  const profileContext = safeGet(ctx, 'profileContext')
  const explicit = optionalText(profileContext?.dir)
  if (explicit !== null) return explicit
  const name = optionalText(profileContext?.name) ?? argvProfile() ?? optionalText(process.env.DSH_PROFILE)
  if (name === null || name === '') return null
  const userHome = optionalText(process.env.USERPROFILE) ?? optionalText(process.env.HOME)
  const home = optionalText(process.env.DSH_HOME) ?? (userHome === null ? null : join(userHome, '.dsh'))
  if (home === null) return null
  return join(home, 'profiles', name)
}

function managerOf(ctx) {
  const service = safeGet(ctx, 'pluginManager')
  return service !== null && service !== undefined && typeof service === 'object' ? service : null
}

function hasMethod(service, method) {
  return service !== null && typeof service[method] === 'function'
}

function projectRegistries(raw) {
  if (raw === null || typeof raw !== 'object') return null
  return {
    registry: raw.registry ?? null,
    fallbackRegistries: Array.isArray(raw.fallbackRegistries)
      ? raw.fallbackRegistries.filter((entry) => typeof entry === 'string')
      : [],
    resolved: raw.resolved ?? null
  }
}

function isProfilePackage(bundle) {
  return bundle?.installed === true && (!bundle.availability || bundle.availability === 'profile') && !bundle.official
}

// 现代宿主省略 update 就是拒绝更新。只有真正缺少 updateBundle 方法的旧宿主
// 才兼容按包名安装的 registry 依赖，绝不把 URL、别名或本地链接当成普通包。
function updateCapability(bundle, manager) {
  if (!isProfilePackage(bundle) || bundle.readOnlyReason || bundle.name === PLUGIN_NAME) return null
  if (hasMethod(manager, 'updateBundle')) {
    return bundle.update === 'registry' || bundle.update === 'git' ? bundle.update : null
  }
  if (bundle.update !== undefined) return bundle.update === 'registry' ? 'registry' : null
  const source = optionalText(bundle.source)
  return !source || source === bundle.name || (source.startsWith(bundle.name + '@') && !source.slice(bundle.name.length + 1).includes(':'))
    ? 'registry' : null
}

/** 契约 §2.3 的 bundle 投影；readOnlyReason 是附加信息，界面据此禁用开关。 */
function projectBundle(raw, manager) {
  const bundle = raw !== null && typeof raw === 'object' ? raw : {}
  const name = optionalText(bundle.name) ?? ''
  return {
    name,
    version: optionalText(bundle.version),
    description: optionalText(bundle.description),
    enabled: bundle.enabled === true,
    installed: bundle.installed === true,
    removable: bundle.removable === true,
    // N6：official 直接读宿主给的 bundle.official，不再用包名前缀猜。
    market: name === PLUGIN_NAME,
    official: bundle.official === true,
    update: updateCapability(bundle, manager),
    source: optionalText(bundle.source),
    availability: optionalText(bundle.availability),
    readOnlyReason: optionalText(bundle.readOnlyReason),
    error:
      bundle.error !== null && typeof bundle.error === 'object'
        ? {
            code: optionalText(bundle.error.code) ?? 'operation-error',
            ...(optionalText(bundle.error.diagnostic) === null
              ? {}
              : { diagnostic: optionalText(bundle.error.diagnostic) })
          }
        : null,
    rows: (Array.isArray(bundle.rows) ? bundle.rows : []).map((row) => ({
      rowId: optionalText(row?.rowId),
      moduleName: optionalText(row?.moduleName),
      entryId: optionalText(row?.entryId)
    }))
  }
}

/** 宿主 inspect 结果 → 预览里的可读摘要（MARKET-TRUST-01）。 */
function projectInspect(raw, target) {
  if (raw === null || typeof raw !== 'object') return { state: 'unknown' }
  if (raw.status === 'refused') return { state: 'refused', problem: optionalText(raw.problem) ?? 'unknown' }
  const kind = optionalText(raw.kind) ?? 'unknown'
  if (kind === 'registry') {
    const name = optionalText(raw.name)
    const version = optionalText(raw.version)
    const nameMatches = name !== null && target.npm !== null && name.toLowerCase() === target.npm.toLowerCase()
    const versionMatches = version !== null && target.npmVersion !== null && version === target.npmVersion
    return {
      state: 'verified-registry',
      kind,
      name,
      version,
      bundle: raw.bundle === true ? true : raw.bundle === false ? false : null,
      nameMatches,
      versionMatches,
      registry: optionalText(raw.registry) ?? null
    }
  }
  return {
    state: 'form-only',
    kind,
    host: optionalText(raw.host) ?? null,
    note: kind === 'git' || kind === 'tarball' ? '仅确认来源形式/主机；未经兼容或源码审核' : undefined
  }
}

/** 预览中展示的公开来源：不泄漏凭据段、查询参数；file:/本地路径只显示为「本地/不可移植」。 */
function publicSourceOf(target) {
  if (target.kind === 'npm') return { label: target.npm + (target.npmVersion ? '@' + target.npmVersion : ''), portable: true }
  if (target.kind === 'git' && target.repo !== null) {
    const r = target.repo
    return { label: r.repoKey + (r.path === null ? '' : '#' + r.path), portable: true }
  }
  if (target.kind === 'tarball') return { label: 'tarball', portable: false }
  return { label: 'unknown', portable: false }
}

function pluginTitle(meta) {
  if (meta === null || typeof meta !== 'object') return null
  const title = meta.title
  if (typeof title === 'string' && title.trim() !== '') return title.trim()
  if (title !== null && typeof title === 'object') {
    for (const key of ['zh', 'en']) {
      const value = title[key]
      if (typeof value === 'string' && value.trim() !== '') return value.trim()
    }
  }
  return null
}

/** 契约 §2.3：plugin 条目要能反查回它的 bundle，靠 rows 的 entryId/moduleName 对照。 */
function bundleNameFor(plugin, bundles) {
  const moduleName = optionalText(plugin?.moduleName)
  const entryId = optionalText(plugin?.entryId)
  for (const bundle of bundles) {
    const name = optionalText(bundle?.name)
    if (name !== null && moduleName !== null && name === moduleName) return name
    for (const row of Array.isArray(bundle?.rows) ? bundle.rows : []) {
      if (entryId !== null && optionalText(row?.entryId) === entryId) return name
      if (moduleName !== null && optionalText(row?.moduleName) === moduleName) return name
    }
  }
  return null
}

function projectPlugin(raw, bundles) {
  const plugin = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    entryId: optionalText(plugin.entryId),
    moduleName: optionalText(plugin.moduleName),
    enabled: plugin.enabled === true,
    fiberPhase: optionalText(plugin.fiberPhase),
    title: pluginTitle(plugin.meta),
    bundle: bundleNameFor(plugin, bundles)
  }
}

/** ManagementError → 契约的 error 对象；没有 message 就按 code 补一条中文说明。 */
function projectChangeError(error) {
  if (error === null || error === undefined || typeof error !== 'object') return null
  const code = optionalText(error.code) ?? 'operation-error'
  const projected = {
    code,
    message: redact(optionalText(error.message) ?? MANAGEMENT_MESSAGE.get(code) ?? '宿主拒绝了这个操作。', { maxChars: 2000 })
  }
  const hint = optionalText(error.hint) ?? MANAGEMENT_HINT.get(code) ?? null
  if (hint !== null) projected.hint = redact(hint, { maxChars: 1000 })
  if (optionalText(error.diagnostic) !== null) projected.diagnostic = redact(error.diagnostic, { maxChars: 4000 })
  if (error.incompatible !== undefined) projected.incompatible = error.incompatible
  return projected
}

/** N6：把官方 updateBundle 预检返回的 invalid-spec 按 diagnostic 语义翻成准确文案。 */
function projectUpdateError(error) {
  if (error === null || typeof error !== 'object') return error
  if (optionalText(error.code) !== 'invalid-spec') return error
  const diagnostic = optionalText(error.diagnostic)
  const text = `${diagnostic ?? ''} ${optionalText(error.message) ?? ''}`.toLowerCase()
  if (/not a version newer than|newer than the installed/.test(text)) {
    return {
      ...error,
      message: '目标版本不比当前已装版本新，已取消更新。',
      hint: '点「重新检查」读取最新版本后再试；目录缓存可能有延迟。'
    }
  }
  if (/not a third-party package|carries plugin management|neither from a registry|no semver version|not updatable/.test(text)) {
    return {
      ...error,
      message: '该包的安装来源不支持在市场里直接更新。',
      hint: '例如本地 link/file 安装、npm 别名依赖或由宿主管理的包；请在终端用 dsh plugin 处理。'
    }
  }
  if (/git|commit|pinned/.test(text)) {
    return {
      ...error,
      message: 'Git 来源的更新需要钉到完整 commit 地址。',
      hint: '目录页未给出该仓库的新 commit；请在终端按仓库命令执行 dsh plugin add。'
    }
  }
  return error
}

function isReadOnlyResult(result) {
  const fromError = optionalText(result?.error?.code)
  const explicit = optionalText(result?.readOnlyReason)
  return (fromError !== null && READ_ONLY_CODES.has(fromError)) || (explicit !== null && READ_ONLY_CODES.has(explicit))
}

function tail(text, limit) {
  return text.length <= limit ? text : text.slice(text.length - limit)
}

function warningsOf(value) {
  return Array.isArray(value.warnings) ? value.warnings.filter((entry) => typeof entry === 'string') : []
}

/**
 * 宿主回了一个**市场读不懂**的 application、且宿主自己没带 error 时，合成一条能解释的 error。
 *
 * 为什么不能只把 ok 改成 false：客户端拿 ok:false 会走 errorCopy，没有 error 时用户只看到
 * 「插件市场内部出错了 / 稍后重试」——那是把「我们读不懂宿主」推给「你网络不好」，
 * 而真正该说的是「宿主回了一个契约之外的状态，市场不猜」。
 * application 原样放进文案（契约 §2.4 是 passthrough），诊断时才知道宿主到底回了什么。
 */
function unreadableApplicationError(application, stage) {
  return {
    code: STAGE_ERROR_CODE.get(stage) ?? 'internal',
    message: `宿主回了一个市场看不懂的结果（application=${JSON.stringify(application)}），不能当成成功。`,
    hint: '看宿主日志里 deepseek-harness-market 的记录；市场不猜没写进契约的状态。'
  }
}

/** 装/更新之后能直接回读的 bundle 快照：以小写名字为键，避免大小写差异被当成两个包。 */
function bundleSnapshot(bundles, manager) {
  const map = new Map()
  for (const raw of Array.isArray(bundles) ? bundles : []) {
    const name = optionalText(raw?.name)
    if (name === null) continue
    map.set(name.toLowerCase(), {
      name,
      version: optionalText(raw?.version),
      enabled: raw?.enabled === true,
      update: updateCapability(raw, manager),
      source: optionalText(raw?.source),
      rawUpdate: optionalText(raw?.update),
      failed: raw?.error !== null && raw?.error !== undefined
    })
  }
  return map
}

function normalizeVersion(value) {
  const text = optionalText(value)
  return text === null ? null : text.replace(/^v/i, '').toLowerCase()
}

/**
 * 装完之后**回读**宿主状态，回答一个 `application` 回答不了的问题：
 * 「东西真的落地了吗、落地的哪个版本、它在跑吗」。
 *
 * 为什么必须回读：`ChangeResult.application` 说的是宿主**执行**了什么，不是**结果**。
 * `applied` 完全可能对应「写进了 node_modules，但 profile 的 bundle 列表里从来没有它」——
 * 用户看到绿色「已安装」，插件却永远不出现。参考实现把这个拆成
 * live | restart | inert | broken，这里对齐，并额外做**版本回读**：目录说 0.63.0、
 * 磁盘上还是 0.62.3 时，界面不能再写「已更新」。
 *
 * 判定手段是**前后对比**而不是猜名字：装之前记一份 bundle 名字表，装之后记一份，
 * 新出现的那个就是这次装上的。这样不必假设「包名 == bundle 名」（两者并不总相等），
 * 也不会因为一个仓库里包名不同就误报 inert。`candidates` 只用于「没有新名字出现」时
 * 判断这次到底是**更新了已有条目**（候选名本来就在表里）还是**什么都没落地**。
 *
 * 状态语义（`null` 表示这次操作不该谈激活，例如 failed / cancelled / 还在等批准构建脚本）：
 *   - `live`      已落地、已启用、宿主没报错；
 *   - `restart`   已落地，但宿主说重启后才生效（**不**等于已生效）；
 *   - `inert`     宿主说成功，但列表里既没有新条目、候选名也不在——很可能是个普通 npm 包，
 *                 不是 bundle；这是以前完全看不见的一类；
 *   - `broken`    条目在列表里但自身带 error；
 *   - `disabled`  条目在列表里但处于停用状态；
 *   - `unknown`   读不回列表（没有 listBundles、调用抛错）或新条目不止一个分不清是哪个——
 *                 **宁可说不知道，也不猜一个状态出来**。
 *
 * 导出只为让回归测试能真调它（源码形状断言测不出这些分支）。
 */
function compareSemverTuple(a, b) {
  const left = String(a ?? '').split('-')[0].split('.').map(Number)
  const right = String(b ?? '').split('-')[0].split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    const l = Number.isFinite(left[i]) ? left[i] : -1
    const r = Number.isFinite(right[i]) ? right[i] : -1
    if (l !== r) return l > r ? 1 : -1
  }
  return 0
}

export function classifyVersionGap(installed, expected, previous) {
  if (installed === null || expected === null) return null
  if (compareSemverTuple(installed, expected) === 0) return null
  if (previous !== null && previous !== undefined && compareSemverTuple(installed, previous) < 0) return 'downgrade'
  if (compareSemverTuple(installed, expected) < 0) return 'mirror-lag'
  return 'newer-than-expected'
}

export function verifyActivation(options = {}) {
  const application = optionalText(options.application) ?? 'failed'
  // 只有「宿主声称成功」的两种 application 才谈得上激活；失败/取消/覆盖都不该给状态。
  if (application !== 'applied' && application !== 'restart-required') return null
  // 还在等用户批准构建脚本时，宿主根本没装，回读必然「没落地」——那不是 inert。
  if (options.pending === true) return null

  const before = options.before instanceof Map ? options.before : null
  const after = options.after instanceof Map ? options.after : null
  const expected = optionalText(options.expectedVersion)
  const reasons = []
  const result = { state: 'unknown', expected, installed: null, enabled: null, versionMatches: null, reasons }

  if (after === null) {
    reasons.push('read-back-unavailable')
    return result
  }

  // 候选名**先去重**再用来判歧义：调用方传进来的这几个字段经常是同一个字符串。
  // install() 传的是 `[hit?.npm, hit?.name, hit?.id, requestedSpec, requestedName]`，而客户端
  // 「更新」发的是 `{ name: bundle.name, spec: bundle.name }` —— npm / name / requestedSpec /
  // requestedName 会撞成同一个值（真实目录里 2288 个有 npm 的条目 **全部** 如此）。
  // 以前这里数的是**出现次数**：更新一个已装插件时 before 里已有它（appeared 为空），
  // 于是走下面 present 分支，present.length > 1 被当成「多个候选都命中」→ 报
  // ambiguous-bundle、状态降级成 unknown，客户端把一次成功的更新渲染成
  // 「已安装，但这次没能回读装载状态」；更糟的是 versionMatches=false 那条「版本没落地」
  // 的告警也被这次误报盖掉（走不到 hit 分支就不会算版本）。
  // 去重后 present.length 才是**不同名字的个数**——两个不同名字各自命中一个 bundle 时
  // 依然算真歧义（下面的反向断言守着这一点）。
  const candidates = [...new Set(
    (Array.isArray(options.candidates) ? options.candidates : [])
      .map((entry) => optionalText(entry))
      .filter((entry) => entry !== null)
      .map((entry) => entry.toLowerCase())
  )]

  let hit = null
  let ambiguous = false
  if (before !== null) {
    const appeared = [...after.keys()].filter((key) => !before.has(key))
    if (appeared.length === 1) {
      hit = after.get(appeared[0])
    } else if (appeared.length > 1) {
      // 一次装出多个 bundle（或本来就有点别的变动）：只在候选名里能唯一确定时才认。
      const matched = appeared.filter((key) => candidates.includes(key))
      if (matched.length === 1) hit = after.get(matched[0])
      else ambiguous = true
    }
  } else {
    // 没有装前的快照：**认不出「谁是这个操作装上的」，但认得出「这个包在不在列表里」**。
    // 后者才是 live/inert 的判据，所以照常判定，只在 reasons 里记下「归因未经证明」——
    // 而不是因为归因不了就把已知的「它在跑」降级成 unknown。
    reasons.push('no-baseline')
  }
  if (hit === null && !ambiguous) {
    const present = candidates.filter((key) => after.has(key))
    if (present.length === 1) hit = after.get(present[0])
    else if (present.length > 1) ambiguous = true
  }

  if (hit === null) {
    if (ambiguous) {
      reasons.push('ambiguous-bundle')
      return result
    }
    if (before === null) {
      // 没有基线**且**列表里也找不到它：既可能是没落地，也可能是包名与 bundle 名毫无关系。
      // 分不清，如实说不知道。
      return result
    }
    result.state = 'inert'
    reasons.push('not-in-bundle-list')
    return result
  }

  result.installed = hit.version
  result.enabled = hit.enabled
  result.versionMatches =
    expected === null || hit.version === null ? null : normalizeVersion(expected) === normalizeVersion(hit.version)

  if (hit.failed === true) {
    result.state = 'broken'
    reasons.push('bundle-reported-error')
    return result
  }
  if (hit.enabled !== true) {
    result.state = 'disabled'
    reasons.push('bundle-disabled')
    return result
  }
  // restart-required 优先于 live：宿主的原话就是「还没生效」，不能因为条目在列表里就改口。
  result.state = application === 'restart-required' ? 'restart' : 'live'
  if (result.versionMatches === false) {
    // P1-1：区分「真降级」与「镜像同步延迟/供应链观察期导致装了较旧版本」：
    // 装后版本 < 装前版本 ⇒ downgrade（绝不可盲目重试）；装后 ≥ 装前但 < 目标 ⇒ mirror-lag（可接受，提示原因）。
    const prevVersion = before && hit && typeof hit.name === 'string' && before.get(hit.name.toLowerCase())
      ? before.get(hit.name.toLowerCase()).version
      : null
    result.previousVersion = optionalText(prevVersion) ?? null
    result.versionIssue = classifyVersionGap(hit.version, expected, prevVersion)
    reasons.push('version-mismatch')
    if (result.versionIssue === 'downgrade') reasons.push('downgrade-detected')
    else reasons.push('mirror-lag')
  }
  return result
}

/** 读一份 bundle 快照；能力缺失或调用失败都返回 null（调用方据此报 unknown，不编状态）。 */
async function captureBundles(manager) {
  if (!hasMethod(manager, 'listBundles')) return null
  try {
    const bundles = await manager.listBundles()
    return bundleSnapshot(bundles, manager)
  } catch (error) {
    console.warn(`[${PLUGIN_NAME}] 回读已安装列表失败，本次操作不报激活状态：${describe(error)}`)
    return null
  }
}

/**
 * 认出这次操作落地的**包名**（不是 bundle 名——热挂载要拿它去 `node_modules` 里找目录）。
 *
 * 顺序与 verifyActivation 的归因同源：先看 before→after 的差集（不假设包名 == bundle 名），
 * 差集不唯一或没有基线时，退回候选里那个**在 after 里出现过**的名字。
 *
 * 大小写必须归一：`bundleSnapshot` 用小写作键（避免大小写差异被当成两个包），
 * 而候选来自目录/用户输入，大小写不保证一致——不归一就会出现「同一个包认不出来」
 * 的静默失败。
 *
 * 返回的是 **after 里记录的真实名字**（不是小写键），因为下一步要拿它拼
 * `node_modules/<name>` 的路径，Windows 之外区分大小写。
 *
 * 认不出来就返回 `null`——不猜一个名字去挂别人的目录。
 *
 * 导出只为让回归测试能真调它（源码形状断言测不出「差集里两个新名字时返回什么」）。
 */
export function resolveInstalledName(before, after, candidates) {
  // 回读不到列表就**什么都认不出**：不是「没有包」，而是「不知道」。
  if (after === null) return null
  const wanted = [...new Set((Array.isArray(candidates) ? candidates : [])
    .map((entry) => optionalText(entry))
    .filter((entry) => entry !== null)
    .map((entry) => entry.toLowerCase()))]
  const pick = (key) => after.get(key)?.name ?? null
  if (before !== null) {
    const appeared = [...after.keys()].filter((key) => !before.has(key))
    if (appeared.length === 1) return pick(appeared[0])
    const matched = appeared.filter((key) => wanted.includes(key))
    if (matched.length === 1) return pick(matched[0])
    if (matched.length > 1) return null
  }
  const present = wanted.filter((key) => after.has(key))
  if (present.length === 1) return pick(present[0])
  return null
}

/** 包目录是否真的存在——`node_modules/<name>`；scoped 包要按 `/` 拆。 */
function packageDirExists(profileDir, name) {
  return existsSync(join(profileDir, 'node_modules', ...name.split('/')))
}

/**
 * 把热挂载的结果并进激活回读：挂上了就是真的在跑，回读状态跟着改成 live。
 *
 * 抽成函数只为一件事——**让它可被测**。这段逻辑此前长在 install 路由内部，
 * 于是「热挂载成功却没把状态改成 live」这类改坏能一路绿到发布（变异测试 M18 实测存活）。
 *
 * 只在**确实有 activation 对象**时改：没有回读结果时凭空造一个 `live` 是无凭据的保证，
 * 比不说更坏（见 verifyActivation 的推理）。
 */
export function mergeHotIntoActivation(activation, hot) {
  const didMount = hot !== null && hot !== undefined && hot.attempted === true && hot.ok === true
  if (!didMount) return activation
  if (activation === null || activation === undefined) return activation
  activation.state = 'live'
  activation.hot = true
  if (!Array.isArray(activation.reasons)) activation.reasons = []
  if (!activation.reasons.includes('hot-mounted')) activation.reasons.push('hot-mounted')
  return activation
}

/**
 * 宿主说「重启后才生效」时，替它把这一步做掉。
 *
 * 只在**真的有必要**时出手，两条前置条件缺一不可：
 *   1. 宿主没装上（`restart-required`）或落地了却没跑起来（activation 不是 live）；
 *   2. 能唯一认出这次装的是哪个包，且它的目录真的在盘上。
 * 其它情况一律不动——装成功了还去挂，会插出第二个 loader 条目，前缀路由重复注册。
 *
 * 挂**不**用于升级：替换一个已经活着的包时，Node 的 ESM 缓存里还是旧模块，
 * 挂上去只是围着旧模块重建 fiber（参考实现 #685 实测过）。升级一律保持「重启后生效」。
 * 判定方式：这个包在装之前**本来就在** bundle 列表里 → 是升级，不热挂。
 *
 * 导出只为让回归测试能真调它——**这是全流程里最该被测的一段**：它在「该不该挂」上判错，
 * 要么白挂一次（插出第二个 loader 条目、前缀路由重复注册），要么永远不挂。
 * `deps.mount` / `deps.profileDir` 是可注入的缝，测试用它们观察「到底调没调」。
 */
export async function attemptHotMount(ctx, facts, deps = {}) {
  const { application, pending, before, after, candidates } = facts
  if (pending === true) return { attempted: false }
  const profileDir = deps.profileDir !== undefined ? deps.profileDir : profileDirOf(ctx)
  const name = resolveInstalledName(before, after, candidates)
  if (name === null) return { attempted: false }
  // 升级（装之前就在列表里）不热挂，理由见上。
  if (before !== null && before.has(name.toLowerCase())) return { attempted: false }
  const confirmedLive = application === 'applied' && verifyActivation(facts)?.state === 'live'
  if (confirmedLive) return { attempted: false }
  if (profileDir === null) {
    return { attempted: true, ok: false, name, reason: '定位不到这个 profile 的目录，热挂载不做（重启后生效） / the profile directory could not be resolved; nothing was hot-mounted' }
  }
  // bundle 名未必等于包名（本仓库别的判定也踩过这条）。目录找不到时先按候选逐个试，
  // 都找不到就如实说「目录不在盘上」，而不是让下游报一个「没有 bundle patch」的假原因。
  let target = name
  if (!packageDirExists(profileDir, target)) {
    const alternate = [...new Set((Array.isArray(candidates) ? candidates : []).filter((entry) => typeof entry === 'string'))]
      .find((entry) => packageDirExists(profileDir, entry))
    if (alternate === undefined) {
      return {
        attempted: true,
        ok: false,
        name,
        reason: `装完之后在 profile 的 node_modules 里找不到 ${name} 的目录，热挂载不做（重启后生效） / ${name} is not in the profile's node_modules after the install; nothing was hot-mounted`
      }
    }
    target = alternate
  }
  // 已经热挂载过的**不重复挂**：第二次会在 YAML 里再插一行，同一条前缀路由注册两遍。
  if (deps.isMounted !== undefined && deps.isMounted(target) === true) {
    return { attempted: true, ok: true, name: target, reason: null, via: null, reused: true }
  }
  const mount = deps.mount ?? hotMount
  const outcome = await mount(ctx, profileDir, target)
  return { attempted: true, name: target, ok: outcome.ok === true, reason: outcome.reason ?? null, via: outcome.via ?? null }
}

/** 热挂载结果进宿主日志：挂上了与没挂上都要留痕，否则用户看到的只有一句横幅。 */
function logHot(hot) {
  if (hot.ok === true) {
    console.log(`[${PLUGIN_NAME}] 热挂载成功：${hot.name}${hot.via === null ? '' : `（经 ${hot.via} 解析 include）`}`)
    return
  }
  console.warn(`[${PLUGIN_NAME}] 热挂载未成功，退回重启路径：${hot.name}——${hot.reason}`)
}

/** 契约 §2.4 / §2.5 的响应；宿主错误码原样透传（契约要求「透传 error.code」）。
 *  导出只为让回归测试能真调它读响应体（源码形状断言测不出 `ok` 的推导行为）。 */
export function sendChangeResult(res, result, stage, activation, hot) {
  const value = result !== null && typeof result === 'object' ? result : {}
  let error = projectChangeError(value.error)
  const application = optionalText(value.application) ?? 'failed'
  const pending = Array.isArray(value.pendingBuilds)
    ? value.pendingBuilds.filter((entry) => typeof entry === 'string')
    : []
  // 记账「改动已落盘、但当前进程还在跑旧代码」——客户端刷新页面后靠它恢复横幅。
  // 热挂载成功时**不记账**：这一条已经生效了，记进去会弹一条假的「待重启」。
  if (hot?.ok !== true) noteRestartFromResult(value, value.target)
  const ok = changeResultOk({
    application,
    hasError: error !== null,
    pendingCount: pending.length,
    // 宿主什么都没回（`{}` / null：既没有 application 也没有 error）时没资格谈成功。
    confirmed: optionalText(value.application) !== null || error !== null
  })
  // **看不懂的结果必须说清楚为什么是失败**（TASK-02 第三项）。
  // 原先这里只排除 'failed'，所以 `application:'unknown'` 会被报成 ok:true；
  // 收紧成封闭集合后，如果只把 ok 改成 false 而不给 error，用户只会看到
  // 「插件市场内部出错了 / 稍后重试」——那是把「我们读不懂宿主」推给「你网络不好」。
  // application **原样透传**（契约 §2.4 就是 passthrough），诊断时才知道宿主到底回了什么。
  if (ok === false && error === null && !CHANGE_APPLICATIONS.has(application)) {
    error = unreadableApplicationError(application, stage)
  }
  const payload = {
    // `cancelled` 单独放行：它是用户自己取消的（宿主可能同时带一个 error 说明原因），
    // 客户端要靠 `application` 渲染「已取消」文案——ok:false 会让 requestJSON 直接抛错，
    // 那条文案就永远不可达。`failed` 一律算失败。
    //
    // **`pendingBuilds` 非空也要放行**（本次修的 bug）：这是「还差你批准一下构建脚本」，
    // 不是失败到底——pnpm 11 遇到未批准的构建脚本会忽略它并非零退出，宿主把这次
    // installBundle 折成 { application:'failed', error, pendingBuilds:['cloudflared'] }。
    // 回 ok:false 会让客户端 requestJSON **直接抛错**，于是客户端那段「读 payload.pendingBuilds
    // 弹批准框」成了**永远不可达的死代码**——用户只看到一条普通错误，**没有任何批准入口**，
    // 装了永远装不上（真实案例：@linxin666/dsh-remote-web-ui 依赖 cloudflared 的 postinstall）。
    //
    // 规则本体在 http.js 的 changeResultOk（三处调用点共用一份，见那里的注释）。
    ok,
    changed: value.changed === true,
    application,
    stage: optionalText(value.stage) ?? stage,
    target: value.target ?? null,
    enabled: value.enabled === undefined ? null : value.enabled === true,
    error,
    warnings: warningsOf(value),
    pendingBuilds: pending,
    // N3：把官方更新回装的事实透传给客户端，让界面能区分「普通失败」与「失败但已回装旧版」。
    ...(value.updated === false ? { updated: false } : {}),
    ...(value.restored === true ? { restored: true } : {}),
    ...(value.restoreFailed === true ? { restoreFailed: true } : {}),
    ...(typeof value.restoreApplication === 'string' ? { restoreApplication: value.restoreApplication } : {})
  }
  // 激活状态是可选的：读不回列表时给 `unknown`（带 reasons），**不给 null 也不给 live**——
  // null 会让客户端以为「这条不用谈激活」，live 就成了无凭据的保证。
  if (activation !== undefined && activation !== null) payload.activation = activation
  // 热挂载的结果是**这一条操作自己的事实**，必须和 activation 一起回去：客户端要能区分
  // 「宿主说重启后生效，市场替它挂上了」和「市场也挂不上，老老实实等重启」。
  // 没尝试时（attempted:false）不带这个字段，免得客户端把「不需要」读成「失败」。
  if (hot !== undefined && hot !== null && hot.attempted === true) {
    payload.hotMounted = hot.ok === true
    if (hot.reason !== null && hot.reason !== undefined) payload.hotMountReason = hot.reason
  }
  const output = value.packageResult?.output
  if (typeof output === 'string' && output !== '') payload.output = tail(output, 2000)
  sendJson(res, 200, payload)
}

/**
 * 按名字在目录里找条目（契约 §2.4 允许 `{name}` 形式）。
 *
 * 按**身份强度**分级，而不是把所有字段混在一个 `find` 里：
 *   1. `id` / `npm` / `url` 是唯一身份 → 命中即确定；
 *   2. `name` 只是显示名，真实目录里有 195 个重名（如 `dsh-memory` 对应 10 个条目、5 个不同 spec）
 *      → 只有一个候选才算确定，多个候选必须报 `ambiguous-install`。
 *
 * 以前是「第一个匹配就装」，用户请求一个重名插件会随机装上别人的包——市场类应用
 * 绝不会这样处理歧义。
 * 导出只为让回归测试能真调它（源码形状断言测不出「重名时到底返回哪个」）。
 */
export function findCatalogItem(items, name) {
  if (name === null) return { item: null, ambiguous: false }
  const byIdentity = items.find(
    (item) => sameKey(item.id, name) || sameKey(item.npm, name) || sameKey(item.url, name)
  )
  if (byIdentity !== undefined) return { item: byIdentity, ambiguous: false }
  const byName = items.filter((item) => sameKey(item.name, name))
  if (byName.length === 1) return { item: byName[0], ambiguous: false }
  if (byName.length > 1) return { item: null, ambiguous: true }
  return { item: null, ambiguous: false }
}

const SEMVER_LIKE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/

/**
 * 把「裸 npm 名」钉成 name@version（目录给了明确版本时）。
 *
 * pnpm 11 对已存在的依赖执行 `pnpm add <裸名>` 是幂等的：打印 Already up to date，
 * package.json 一个字节都不动——目录显示「更新到 0.63.0」，安装却永远停在 0.62.3，
 * 宿主随后还按「本来就装着」回一个 restart-required，界面上就成了
 * 「点更新 → 已安装，重启后生效 → 可更新角标却一直是 2」的死循环。
 * 所以更新必须带版本。spec 不是裸 npm 名（URL 仓库地址、已带版本的写法）
 * 或版本字段不像 semver 时，原样放行给宿主。
 */
function pinnedNpmSpec(hit, spec) {
  const npm = optionalText(hit?.npm)
  const versionRaw = optionalText(hit?.version)
  if (npm === null || versionRaw === null || spec !== npm) return spec
  const version = versionRaw.replace(/^v/, '')
  return SEMVER_LIKE.test(version) ? `${npm}@${version}` : spec
}

/**
 * 这次「更新」能不能走官方 pluginManager.updateBundle。
 *
 * 宿主 0.2.2+ 提供了带兼容预检与失败回装的 updateBundle(name, version, options)；
 * 旧宿主没有这个方法，才退回 installBundle。判断只认方法存在性，不猜版本号。
 *
 * 两种官方形态：
 *  - registry：npm 名 + semver 版本（**不能传 options.spec**，官方 checkRegistryUpdate 会拒）；
 *  - git：`bundle.update === 'git'` 的包，传钉到**完整 40 位 commit** 的 `gitSpec`
 *    （官方 planGitUpdate 要求同一仓库目录且 pinned commit）。
 *    没有完整 commit 时不退回 installBundle 绕过 updateRefusal，如实返回不支持。
 */
function officialUpdateTarget(job) {
  const gitSpec = optionalText(job.gitSpec)
  if (gitSpec !== null) {
    if (!pinnedGitSpec(gitSpec)) return null
    const name = optionalText(job.bundleName) ?? optionalText(job.npm) ?? optionalText(job.name)
    const versionRaw = optionalText(job.expectedVersion)
    if (name === null || versionRaw === null) return null
    const version = versionRaw.replace(/^v/, '')
    if (!SEMVER_LIKE.test(version)) return null
    return { name, version, spec: gitSpec }
  }
  const npm = optionalText(job.npm)
  const versionRaw = optionalText(job.expectedVersion)
  if (npm === null || versionRaw === null) return null
  const version = versionRaw.replace(/^v/, '')
  if (!SEMVER_LIKE.test(version)) return null
  return { name: npm, version }
}

/**
 * 把 official updateBundle 的 { from, to, step, result, restore } 投影成 ChangeResult 形状。
 *
 * 官方更新失败时会把**旧版本回装结果放在 `restore`**（`result` 仍是失败的那次安装）。
 * 回装成功**不是更新成功**（N3）：顶层 application 必须保持失败，`restored` 只说明
 * 「旧版本已经回来了」，让界面能提示「升级未生效，已回装到旧版本」。
 * 回装也失败时另设 `restoreFailed: true` —— 此时旧版本已被移除且未恢复，必须醒目告知。
 */
function updateResultShape(value) {
  const outer = value !== null && typeof value === 'object' ? value : {}
  const result = outer.result !== null && typeof outer.result === 'object' ? outer.result : outer
  const restore = outer.restore !== null && typeof outer.restore === 'object' ? outer.restore : null
  const failed = result !== null && typeof result === 'object'
    && (result.application === 'failed' || result.application === 'cancelled' || result.error !== undefined)
  // 没有失败或没有回装（如 check 预检拒绝、用户取消、无 hmr 安装失败）：
  // 普通结果直接投影（保留 cancelled 等原始 application）；只有「失败 + 回装」
  // 才进入回滚语义，避免把没回滚的预检失败也说成「已执行回装」。
  if (!failed || restore === null) {
    const shape = result !== null && typeof result === 'object' ? { ...result } : {}
    if (shape.stage === undefined && typeof outer.step === 'string') shape.stage = outer.step
    if (shape.target === undefined) shape.target = typeof outer.to === 'string' ? outer.to : (typeof outer.from === 'string' ? outer.from : undefined)
    return shape
  }
  const restoreOk = restore !== null && (restore.application === 'applied' || restore.application === 'restart-required')
  const shape = {
    application: 'failed',
    changed: restoreOk || result.changed === true,
    stage: typeof result.stage === 'string' ? result.stage : (typeof outer.step === 'string' ? outer.step : 'install'),
    target: result.target ?? outer.to ?? null,
    updated: false,
    restored: restoreOk,
    ...(restore !== null ? { restoreApplication: typeof restore.application === 'string' ? restore.application : 'failed' } : {}),
    ...(restore !== null && !restoreOk ? { restoreFailed: true } : {}),
    error: result.error ?? { code: 'operation-error', diagnostic: '更新未生效，已执行回装' },
    ...(Array.isArray(result.pendingBuilds) ? { pendingBuilds: result.pendingBuilds } : {})
  }
  return shape
}

function invalidQuery(res, picked) {
  sendError(res, 400, 'bad-request', { message: picked.message, hint: picked.hint })
}

/**
 * 「改动已落盘、但当前进程还在跑旧代码」的**宿主半记账**（v1.2.0 第六轮）。
 *
 * 为什么必须放在宿主半，而不是像以前那样只记在客户端 React state 里：
 * 那个状态**刷新页面就没了**，而「待重启」是**磁盘上的事实**，不会因为刷新而消失。
 * 后果是用户更新完插件、随手刷新一下，横幅消失 → 他以为已经生效，其实宿主仍在跑旧代码
 * （真实案例：用户更新 dsh-mobile 0.6.1→0.6.2 后问「是默认生效的吗」）。
 *
 * 语义边界（这是它能成立的关键）：
 *   - 进程内的模块级变量。宿主**真重启**时进程换了，这个变量自然重置为空
 *     —— 恰好就是正确的语义（重启过了就不 pending），不需要任何落盘或过期逻辑；
 *   - 只记「宿主明说 restart-required / requiresRestart」的结果，不猜。装新包（applied）
 *     不算，因为它已经热生效了；
 *   - 上限 32 条，防止长时间不重启时无限增长。
 */
const restartPending = { names: [], marketVersion: null, at: 0 }

/** 记一笔待重启。/status 每次都会带上它，所以刷新页面不会再丢。 */
export function noteRestartFromResult(value, fallbackTarget) {
  const source = value !== null && typeof value === 'object' ? value : {}
  const needs = source.application === 'restart-required' || source.requiresRestart === true
  if (!needs) return
  const target = optionalText(source.target) ?? optionalText(fallbackTarget)
  if (target !== null && restartPending.names.indexOf(target) === -1) {
    restartPending.names.push(target)
    if (restartPending.names.length > 32) restartPending.names.shift()
  }
  // 市场自身的自更新：正文要说「插件市场已更新到 v…」，不能混进插件名单里。
  const to = optionalText(source.to)
  if (to !== null) restartPending.marketVersion = to
  restartPending.at = Date.now()
}

/** /status 用的快照。没有待重启项时返回 null，客户端据此不显示横幅。 */
export function restartPendingSnapshot() {
  if (restartPending.names.length === 0 && restartPending.marketVersion === null) return null
  return {
    names: restartPending.names.slice(),
    marketVersion: restartPending.marketVersion,
    since: restartPending.at
  }
}

function createHandlers(ctx, catalog, selfUpdate, config = {}) {
  /**
   * 安装作业队列（v1.3.5）：发起即返回，装完再报。见 lib/install-jobs.js 的长注释。
   *
   * 放在 createHandlers 里（而不是模块级）：它必须在 `runInstallJob` 的作用域内，
   * 而 runInstallJob 用到 ctx / catalog / 热挂载这些闭包状态。作业**只活在当前进程**，
   * 宿主重启后清空——重启后 pnpm 子进程已不归我们管，把旧作业说成"还在跑"就是撒谎。
   */
  const marketPrefsDir = profileDirOf(ctx)
  const marketPrefsStore = createMarketPrefs(marketPrefsDir !== null ? { profileDir: marketPrefsDir } : {})
  // MARKET-UPDATE-02：暂缓规则按 profile 持久化（无 profileDir 时不落盘到全局 ~/.dsh 以免跨 profile 串
  const snoozeStore = marketPrefsDir !== null ? createSnoozeStore({ profileDir: marketPrefsDir }) : null
  const opSummaryStore = marketPrefsDir !== null ? createOpSummaryStore({ profileDir: marketPrefsDir }) : null
  // 当拿不到 profileDir 时，createMarketPrefs 默认用 ~/.dsh/plugin-market/market-prefs.json。

  function bundleManifestWarnings(bundleName) {
    const pd = profileDirOf(ctx)
    if (pd === null) return []
    try {
      const pkgPath = join(pd, 'node_modules', ...String(bundleName).split('/'), 'package.json')
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
      const audit = auditBundleManifest(pkg)
      const list = Array.isArray(audit) ? audit : (Array.isArray(audit?.warnings) ? audit.warnings : [])
      return list.map((w) => typeof w === 'string' ? w : (w.message ?? w.code)).filter(Boolean)
    } catch {
      return []
    }
  }

  function buildDiagnosticsText(jobId) {
    const list = jobs.list()
    const all = [...(list.active ?? []), ...(list.finished ?? [])]
    const targets = typeof jobId === 'string' && jobId !== '' ? all.filter((j) => j.id === jobId) : all.slice(0, 5)
    const lines = [
      `plugin: ${PLUGIN_NAME}@${PLUGIN_VERSION}`,
      `host: ${JSON.stringify(hostInfo(ctx))}`,
      `manager: ${JSON.stringify({ available: hasMethod(managerOf(ctx), 'installBundle') })}`
    ]
    for (const j of targets) {
      lines.push(`job ${j.id} (${j.label ?? j.name ?? j.key}): state=${j.state} phase=${j.phase ?? 'n/a'}`, ...((j.logTail ?? []).slice(-20)))
    }
    return redact(lines.join('\n'), { maxChars: 12000 })
  }

  const jobs = createInstallJobQueue({
    runJob: (job) => runInstallJob(job),
    // N7：并发数必须有上限。宿主 updateBundle/installBundle 虽有 withFileLock 串行化写
    // profile，但每个并发作业还会并发跑 pnpm view 预检、listBundles 与前后差集扫描——
    // 填 20 只会抢 CPU 和镜像网络。上限 4，非法值回落 1。
    concurrency: Math.min(4, Number.isSafeInteger(config?.installConcurrency) && config.installConcurrency > 0
      ? config.installConcurrency
      : 1)
  })

  /**
   * 「一键重启能不能用」的判定，**每次读时重算**（与 POST /restart 用同一个函数，
   * 两处不会漂移）。不用模块级常量：调试器是运行期状态（附着/断开），
   * 缓存一次会让按钮在调试结束后仍然不出现。
   *
   * `req` 用来做 `reachable` 的**预测**：这个端点的请求本身就能告诉我们
   * 「同一个页面发出的 POST 能不能过围墙」（反代后面、带转发头、Host 不是回环
   * ——这些失败原因与 POST 完全一致），于是横幅能说出为什么没有按钮，
   * 而不是渲染一个必然 403 的按钮。
   */
  function restartStatus(req) {
    const decision = restartDecision(config)
    return {
      available: decision.allowed === true,
      reachable: restartReachableFrom(req),
      reason: decision.reason
    }
  }

  /** 目录不可用时如实报错，绝不用空列表冒充「没有结果」。 */
  async function requireCatalog(res) {
    const loaded = await catalog.ensure()
    if (loaded.ok !== true) {
      // 把尝试序列写进宿主日志：界面只看到一句 hint，排查时要知道每个源各自的失败原因。
      const tried = (loaded.attempts ?? []).map((attempt) => `${attempt.label}：${attempt.reason}`).join('；')
      console.warn(`[${PLUGIN_NAME}] 目录抓取失败（${loaded.code}）：${tried === '' ? '没有可用源' : tried}`)
      sendError(res, loaded.status ?? 502, loaded.code, { message: loaded.message, hint: loaded.hint })
      return null
    }
    return loaded.cache
  }

  /** 目录页顺带展示安装状态；pluginManager 出错不该让浏览整个失败，但要留下日志。 */
  async function listBundlesSafe() {
    const manager = managerOf(ctx)
    if (!hasMethod(manager, 'listBundles')) return { available: false, bundles: [] }
    try {
      const bundles = await manager.listBundles()
      return { available: Array.isArray(bundles), bundles: Array.isArray(bundles)
        ? bundles.filter(isProfilePackage).map(bundle => ({ ...bundle, update: updateCapability(bundle, manager) }))
        : [] }
    } catch (error) {
      console.warn(`[${PLUGIN_NAME}] 读取已安装列表失败，本次目录结果不带安装标记：${describe(error)}`)
      return { available: false, bundles: [] }
    }
  }

  /**
   * 真正执行一次安装（**不碰 res**）——原 `/install` 的内联逻辑搬到这里。
   *
   * 返回 `{ ok, payload, activation, hot }`：`payload` 是宿主 ChangeResult，
   * 两种消费方式共用：前台路径直接 sendChangeResult，异步路径存进作业结果。
   *
   * **为什么错误也返回 payload 而不是抛**：`sendChangeResult` 负责把宿主的拒绝
   * （already-installed / not-allowed / incompatible-version…）翻成契约错误码，
   * 异步路径必须能复用同一份翻译——否则队列里的失败会退化成一句「安装失败」，
   * 而用户真正需要的是「宿主认为这个包已经存在，去终端 dsh plugin add …」。
   */
  async function runInstallJob(job) {
    const { spec, requestId, approvedBuilds, kind } = job
    const manager = managerOf(ctx)
    if (kind === 'update' ? (!hasMethod(manager, 'updateBundle') && !hasMethod(manager, 'installBundle')) : !hasMethod(manager, 'installBundle')) {
      return { ok: false, payload: { application: 'failed', error: { code: 'manager-unavailable' } } }
    }

    const options = {}
    if (typeof requestId === 'string' && requestId !== '') options.requestId = requestId
    // 契约 §2.4：空数组不传，避免让宿主以为用户批准过什么。
    if (Array.isArray(approvedBuilds) && approvedBuilds.length > 0) options.approvedBuilds = approvedBuilds
    // MARKET-TRUST-01：身份与精确版本都确认（目录给了可核验的 npm 包名@版本）且宿主支持 expected 时，
    if (job.expectedNpm !== null && job.expectedNpm !== undefined && job.expectedNpmVersion !== null && job.expectedNpmVersion !== undefined) {
      options.expected = { name: job.expectedNpm, version: job.expectedNpmVersion }
    }

    // 装之前先记一份 bundle 名字表：装完之后靠**前后差集**认出这次装上的到底是哪个 bundle，
    // 而不是假设「包名 == bundle 名」（两者并不总相等）。读不到就退化成 unknown，不猜。
    const before = await captureBundles(manager)

    let result
    try {
      // 排队时目录可能刷新。同一 ID 即使版本未变，来源、提交或扫描结果变化也要重新确认。
      if (job.catalogId && job.catalogFingerprint) {
        const snapshot = catalog.peek()
        const current = resolveCatalogTarget(snapshot?.plugins, { id: job.catalogId })
        if (!current.ok || JSON.stringify(targetFingerprint(current.item)) !== job.catalogFingerprint) {
          const error = { code: 'target-changed', message: '排队期间安装目标或扫描信息已变化，已跳过。', hint: '请刷新目录后重新确认。' }
          return { ok: false, skipped: true, payload: { changed: false, application: 'failed', error }, error }
        }
      }
      // 更新优先走官方 updateBundle：它做版本/兼容性预检、精确版本写入，并在失败时
      // 回装旧版本（restorePrevious）。旧宿主没有这个方法时才退回 installBundle。
      const update = kind === 'update' ? officialUpdateTarget(job) : null
      if (kind === 'update') {
        const installed = before?.get(update?.name.toLowerCase())
        if (update && (!installed?.update || (job.bundleName && installed.name !== job.bundleName))) {
          const error = { code: 'invalid-spec', message: '当前安装来源不支持自动更新，请重新检查插件列表。' }
          return { ok: false, payload: { changed: false, application: 'failed', error }, error }
        }
        const git = installed?.update === 'git' || !!job.gitSpec || !job.npm
        if (!update || (git && (!update.spec || installed?.update !== 'git' || !hasMethod(manager, 'updateBundle')))) {
          const error = git
            ? { code: 'invalid-spec', message: '无法自动更新 Git 插件。', hint: '需要宿主支持 Git 更新，并提供同一仓库的完整提交地址。' }
            : { code: 'invalid-spec', message: '目录缺少有效的目标版本。' }
          return { ok: false, payload: { changed: false, application: 'failed', error }, error }
        }
        if (job.expectedInstalledVersion && (!installed || !installed.version || normalizeVersion(installed.version) !== normalizeVersion(job.expectedInstalledVersion))) {
          const error = { code: 'target-changed', message: '执行前发现已装版本已变为 ' + (installed && installed.version ? 'v' + installed.version : '未安装') + '（计划基线 v' + job.expectedInstalledVersion + '），该项已跳过。', hint: '刷新列表查看最新状态。' }
          return { ok: false, skipped: true, payload: { changed: false, application: 'failed', error }, error }
        }
        // 身份绑定（MARKET-TRUST-01）：更新目标必须与宿主回读的已装来源一致。
        if (git) {
          const installedRepo = installed?.source === null || installed?.source === undefined
            ? null
            : parseRepoIdentity(installed.source)
          const wantedRepo = job.repoIdentity === null || job.repoIdentity === undefined ? null : job.repoIdentity
          if (installedRepo === null || wantedRepo === null || !sameRepoIdentity(installedRepo, wantedRepo)) {
            const error = { code: 'invalid-spec', message: '已装来源与目录目标不是同一个仓库，已拒绝自动更新。', hint: '确认这个插件确实是从该目录条目安装的；重装请用目录页的安装命令。' }
            return { ok: false, payload: { changed: false, application: 'failed', error }, error }
          }
        } else {
          const installedSource = installed?.source === null || installed?.source === undefined ? null : installed.source
          if (installedSource !== null) {
            const installedName = registrySourceName(installedSource)
            const wantedName = optionalText(job.npm) === null ? null : optionalText(job.npm).toLowerCase()
            if (installedName === null || wantedName === null || installedName !== wantedName) {
              const error = { code: 'invalid-spec', message: '已装来源与目录目标不是同一个包，已拒绝自动更新。', hint: '确认这个插件确实是从该目录条目安装的；重装请用目录页的安装命令。' }
              return { ok: false, payload: { changed: false, application: 'failed', error }, error }
            }
          }
        }
      }
      if (update !== null && hasMethod(manager, 'updateBundle')) {
        const updateOptions = {}
        if (typeof requestId === 'string' && requestId !== '') updateOptions.requestId = requestId
        if (Array.isArray(approvedBuilds) && approvedBuilds.length > 0) updateOptions.approvedBuilds = approvedBuilds
        if (typeof update.spec === 'string' && update.spec !== '') updateOptions.spec = update.spec
        result = updateResultShape(await manager.updateBundle(
          update.name,
          update.version,
          Object.keys(updateOptions).length > 0 ? updateOptions : undefined
        ))
        if (result && result.error) result = { ...result, error: projectUpdateError(result.error) }
      } else if (kind === 'update') {
        // MARKET-UPDATE-01：宿主不支持官方 updateBundle 时拒绝更新，绝不降级 installBundle 绕过兼容预检、也不卸载再装。
        const error = { code: 'invalid-spec', message: '当前宿主不支持官方更新接口（updateBundle），市场不会降级绕过预检。', hint: '请升级 DSH，或在官方「插件」管理页更新该包。' }
        return { ok: false, payload: { changed: false, application: 'failed', error }, error }
      } else {
        result = await manager.installBundle(spec, Object.keys(options).length > 0 ? options : undefined)
      }
    } catch (error) {
      return {
        ok: false,
        payload: {
          application: 'failed',
          error: {
            code: 'install-failed',
            message: '安装调用失败。',
            hint: `宿主 installBundle 抛错：${describe(error)}；看宿主日志，确认网络与 pnpm 可用后重试。`
          }
        }
      }
    }
    if (isReadOnlyResult(result)) {
      return {
        ok: false,
        payload: {
          application: 'failed',
          error: {
            code: 'not-allowed',
            message: '当前 profile 不允许安装插件。',
            hint: '用 dsh plugin 命令行安装，或换一个可管理的 profile。'
          }
        }
      }
    }

    // 更新路径的兜底诊断：新宿主走 updateBundle；旧宿主没有 updateBundle 时才落到
    // installBundle，可能撞上 already-installed。必须说清「宿主认为这个包已经存在」
    // 以及该怎么绕，而不是把宿主那句「宿主拒绝了」原样丢给用户。
    const failureCode = result !== null && typeof result === 'object' && result.error && typeof result.error.code === 'string'
      ? result.error.code
      : ''
    if (failureCode === 'already-installed' && kind === 'update') {
      const atVersion = optionalText(result?.error?.version) ?? ''
      return {
        ok: false,
        payload: {
          application: 'failed',
          target: job.label,
          error: {
            code: 'already-installed',
            message: '宿主认为这个包已经存在，因此拒绝了这次更新。',
            hint: '在终端执行 `dsh plugin add ' + (optionalText(job.spec) ?? job.name) + (atVersion === '' ? '' : '@' + atVersion) +
              '`；宿主同一入口既装也升，这一步会真正把版本推上去。'
          }
        }
      }
    }

    const shape = result !== null && typeof result === 'object' ? result : {}
    const after = await captureBundles(manager)
    // 候选身份：目录条目的 npm 名 / 显示名 / 用户给的名字 / spec。
    // 判定按 before→after 差集优先，这些只是差集不唯一时的兜底（见 verifyActivation）。
    const candidates = [job.npm, job.name, job.label, spec].filter((entry) => typeof entry === 'string' && entry !== '')
    const activation = verifyActivation({
      application: optionalText(shape.application) ?? 'failed',
      pending: Array.isArray(shape.pendingBuilds) && shape.pendingBuilds.length > 0,
      before,
      after,
      // 目录条目的真实身份可能和 bundle 名不同：几个候选都交给判定。
      candidates,
      // 版本回读的期望值取自**目录**（用户点的就是那个版本），不是宿主回显。
      expectedVersion: job.expectedVersion
    })
    // 宿主说「重启后生效」时，替它把这一步做掉（见 hot-mount.js 的推理）。
    const hot = await attemptHotMount(
      ctx,
      {
        application: optionalText(shape.application) ?? 'failed',
        pending: Array.isArray(shape.pendingBuilds) && shape.pendingBuilds.length > 0,
        before,
        after,
        candidates
      },
      // 本该会话已经热挂载过的包不重复挂：第二次会在 YAML 里再插一行，
      // 同一条前缀路由注册两遍（宿主对重复注册会 throw）。
      { isMounted: isHotMounted }
    )
    if (hot.attempted === true) {
      logHot(hot)
      // 挂上了就是真的在跑：把回读状态改成 live（并且不再记待重启）。
      // 只在真挂上时改；attempted 但失败的不动——回读说什么就是什么。
      mergeHotIntoActivation(activation, hot)
    }
    // N4：异步路径也要记待重启（否则刷新页面后 /status 的 pendingRestart 是空的）。
    // 和 sendChangeResult 同一条规则：热挂载成功时不记账。
    if (hot?.ok !== true) noteRestartFromResult(result, result.target ?? job.label)

    // **作业成败按宿主的应用结果定，不按「调用没抛错」定**（v1.4.1 修的 bug）。
    //
    // 原先这里无条件 `ok: true`，于是：宿主把这次安装判成 `application:'failed'`
    // （pnpm 非零退出、EPERM、被占用…）时，作业层仍然记成 `succeeded`。
    // 后果有两层，都在真实使用里撞到了：
    //   ① `alreadyDone` 用「这个作业 succeeded」作判据 → 界面对一个**没装上**的包
    //      弹出「刚刚已经装好了，不用重复安装」（2026-11-18 实测，3 个更新全 EPERM 失败）；
    //   ② `/install-jobs` 的 `state` 说成功，任何按作业状态汇报的调用方都会被骗。
    //
    // `application` 的封闭集合见 http.js 的 CHANGE_APPLICATIONS：只有 `applied` 与
    // `restart-required`（以及热挂载成功）算装上了；`failed` / `cancelled` / `unknown`
    // 都不是。**`pendingBuilds` 非空不算失败**——那是在等用户批准，不是装不上。
    const pendingBuilds = Array.isArray(shape.pendingBuilds) && shape.pendingBuilds.length > 0
    const application = optionalText(shape.application) ?? 'failed'
    if (opSummaryStore !== null && !pendingBuilds && application !== 'cancelled') {
      const summaryCode = shape.restoreFailed === true ? 'restore-failed'
        : shape.restored === true ? 'update-failed'
        : activation?.versionMatches === false ? 'version-mismatch'
        : (application === 'applied' || application === 'restart-required') ? 'ok' : 'failed'
      void opSummaryStore.record({
        kind: kind === 'update' ? 'update' : 'install',
        // updateBundle 的 target 可能只是目标版本，不能拿它当包名。
        packageName: optionalText(job.npm) ?? optionalText(shape.bundle) ?? optionalText(job.bundleName) ?? optionalText(job.name),
        version: job.expectedVersion ?? shape.version,
        code: summaryCode
      })
    }
    const hotOk = hot?.ok === true
    // N3：官方更新失败但回装旧版成功时，updateResultShape 给的 application 是 'failed'、
    // restored=true。绝不能把它记成成功（否则队列标记 succeeded、alreadyDone 吞掉重试）。
    const rollbackFailed = shape.updated === false && (shape.restored === true || shape.restoreFailed === true)
    const appliedOk = !rollbackFailed && (application === 'applied' || application === 'restart-required' || hotOk)
    if (!pendingBuilds && application === 'cancelled') return { ok: false, state: 'cancelled', payload: result }
    if (!pendingBuilds && !appliedOk) {
      return {
        ok: false,
        payload: result,
        activation,
        hot,
        // 给作业层与客户端一句**照做得到**的原因；详细诊断仍在 payload.error 里。
        error: shortInstallError(result) || (rollbackFailed
          ? (shape.restoreFailed === true
            ? '更新未生效，且旧版本自动恢复失败；请在终端执行 dsh plugin add <name>@<旧版本>。'
            : '更新未生效，已自动回装旧版本。')
          : `宿主报告安装没有生效（application=${application}）`)
      }
    }
    return { ok: true, payload: result, activation, hot }
  }

  // 目录未收录的 registry 包版本探测缓存（5 分钟 TTL，最多 256 条；同包在飞去重）。
  const UNLISTED_TTL_MS = 5 * 60 * 1000
  const unlistedProbeCache = new Map()

  function parseListedLatest(result, installedVersion) {
    if (result === null || typeof result !== 'object' || result.status !== 'listed') return null
    const versions = Array.isArray(result.versions) ? result.versions : []
    const usable = versions.filter((v) => v && typeof v.version === 'string' && !v.incompatible)
    const chosen = (usable.length > 0 ? usable : versions).find((v) => v && typeof v.version === 'string')
    return chosen ? chosen.version : (optionalText(result.installed) ?? installedVersion ?? null)
  }

  // 只缓存成功查到的最新版本字符串（TTL 5 分钟，上限 256 条）；查不到不缓存，断网恢复后可立即重试。
  async function probeOneUnlisted(manager, name, version) {
    const cached = unlistedProbeCache.get(name)
    if (cached && Date.now() - cached.checkedAt < UNLISTED_TTL_MS) return cached.value
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    let timer = null
    try {
      timer = setTimeout(() => { if (controller) controller.abort() }, 2500)
      if (timer.unref) timer.unref()
      const raw = await manager.listVersions(name, undefined, controller ? controller.signal : undefined)
      const latest = parseListedLatest(raw, version)
      if (latest === null) return null
      if (unlistedProbeCache.size >= 256) unlistedProbeCache.delete(unlistedProbeCache.keys().next().value)
      unlistedProbeCache.set(name, { checkedAt: Date.now(), value: latest })
      return latest
    } catch {
      return null
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  async function resolveUnlistedRegistryVersions(manager, rawJoined, catalogAvailable) {
    const map = new Map()
    if (!catalogAvailable || !hasMethod(manager, 'listVersions')) return map
    const list = (Array.isArray(rawJoined) ? rawJoined : []).filter((b) =>
      b && b.update === 'registry' && b.installed === true && b.latest === null && isProfilePackage(b) && b.name !== PLUGIN_NAME
    ).slice(0, 8)
    let cursor = 0
    const worker = async () => {
      while (cursor < list.length) {
        const item = list[cursor++]
        const latest = await probeOneUnlisted(manager, item.name, item.version)
        if (latest !== null) map.set(item.name, latest)
      }
    }
    await Promise.all(Array.from({ length: Math.min(2, list.length) }, () => worker()))
    return map
  }

  return {
    /**
     * MARKET-UPDATE-02：暂缓规则读取与变更。
     */
    async updateSnooze(req, res) {
      const method = String(req.method ?? 'GET').toUpperCase()
      if (method === 'POST') {
        if (!requireSameOrigin(req, res)) return
        if (snoozeStore === null) {
          sendError(res, 503, 'internal', { message: '当前环境无法定位 profile 目录，暂缓规则不落盘。' })
          return
        }
        const body = await readJsonObject(req, res)
        if (body.ok !== true) return
        const payload = body.value
        const action = optionalText(payload.action)
        if (action === 'prune') {
          // 清理已失效规则：必须实时成功读取已装列表与目录（离线/读失败时不能用空列表误判全部规则失效），
          // 且确认删除必须绑定预览返回的 staleKeys（不扩大到预览之后才出现的规则）。
          const manager = managerOf(ctx)
          if (!hasMethod(manager, 'listBundles')) {
            sendError(res, 503, 'manager-unavailable', { message: '宿主暂不支持读取已安装插件列表，未清理任何暂缓规则。' })
            return
          }
          let rawBundles = []
          try {
            const listed = await manager.listBundles()
            if (!Array.isArray(listed)) throw new Error('listBundles-non-array')
            rawBundles = listed.map((b) => projectBundle(b, manager))
          } catch {
            sendError(res, 503, 'bundles-unavailable', { message: '读取已安装插件列表失败，未清理任何暂缓规则。' })
            return
          }
          const loaded = await catalog.ensure().catch(() => ({ ok: false }))
          // SWR 再验证期间 ensure() 立即返回旧缓存（revalidating:true、stale:false）：旧数据尚未与上游核对完，
          // 绝不能据此判定哪些暂缓规则「已失效」，等后台刷新落地后再试。
          if (loaded.ok !== true || !loaded.cache || loaded.revalidating === true || loaded.cache.revalidating === true || loaded.cache.stale === true || !Array.isArray(loaded.cache.plugins)) {
            sendError(res, 502, 'catalog-unavailable', { message: loaded.revalidating === true || (loaded.cache && loaded.cache.revalidating === true) ? '目录正在后台更新，为避免旧数据误判，请稍后再检查或清理失效暂缓规则。' : '目录暂不可用或已过期，无法核实哪些暂缓规则失效，未清理任何规则。' })
            return
          }
          const joined = joinBundles(rawBundles, loaded.cache.plugins)
          const doc = await snoozeStore.read()
          const currentStale = findStaleRules(doc, joined)
          if (payload.confirm !== true) {
            sendJson(res, 200, { ok: true, preview: true, staleKeys: currentStale, count: currentStale.length })
            return
          }
          if (!Array.isArray(payload.staleKeys)) {
            sendError(res, 400, 'bad-request', { message: '确认清理必须携带预览返回的 staleKeys，请先重新检查失效规则。' })
            return
          }
          const allowed = new Set(currentStale)
          const stale = []
          for (const k of payload.staleKeys) {
            if (typeof k === 'string' && allowed.has(k) && !stale.includes(k)) stale.push(k)
          }
          if (stale.length === 0) {
            sendJson(res, 200, { ok: true, removed: 0, staleKeys: [], updateSnooze: doc })
            return
          }
          const out = await snoozeStore.update({ remove: stale })
          sendJson(res, 200, { ok: out.ok === true, removed: stale.length, staleKeys: stale, updateSnooze: out.value, warning: out.code })
          return
        }
        const name = optionalText(payload.name)
        const version = optionalText(payload.version)
        if (name === null || version === null) {
          sendError(res, 400, 'bad-request', { message: '需要 name 与要暂缓/恢复的目标版本 version。' })
          return
        }
        // 从当前 join 出的 bundle 里核实该包身份与目标版本（客户端只给 name+version，packageIdentity 由服务端算）。
        const manager = managerOf(ctx)
        let rawBundles = []
        if (hasMethod(manager, 'listBundles')) {
          try { rawBundles = await manager.listBundles() } catch {}
        }
        const loaded = await catalog.ensure()
        if (loaded.ok !== true) {
          sendError(res, 502, 'catalog-unavailable', { message: '目录暂不可用，无法核实插件身份，暂缓操作未写入。' })
          return
        }
        const joined = joinBundles(rawBundles.map((b) => projectBundle(b, manager)), loaded.cache.plugins)
        const target = joined.find((b) => sameKey(b.name, name) && b.installed === true && !b.official)
        if (!target || target.latest === null) {
          sendError(res, 400, 'bad-request', { message: '找不到这个已安装插件的可更新目标版本。' })
          return
        }
        if (String(target.latest) !== String(version).replace(/^v/, '')) {
          sendError(res, 409, 'target-changed', { message: '目标版本已变为 v' + target.latest + '，请刷新列表后再操作。' })
          return
        }
        const identity = packageIdentityOf(target)
        if (identity === null) {
          sendError(res, 400, 'invalid-spec', { message: '无法确认该插件的来源身份，不能写入暂缓规则。' })
          return
        }
        const out = action === 'restore'
          ? await snoozeStore.update({ remove: [identity + '@' + String(version).replace(/^v/, '').toLowerCase()] })
          : await snoozeStore.update({ add: [{ packageIdentity: identity, targetVersion: String(version) }] })
        if (out.ok !== true) {
          sendError(res, out.code === 'limit-exceeded' ? 409 : 400, out.code === 'limit-exceeded' ? 'limit-exceeded' : 'bad-request', { message: out.message })
          return
        }
        sendJson(res, 200, { ok: true, updateSnooze: out.value })
        return
      }
      sendJson(res, 200, { ok: true, updateSnooze: snoozeStore !== null ? await snoozeStore.read() : { schemaVersion: 1, items: [] }, warning: snoozeStore?.warning() ?? (snoozeStore === null ? 'no-profile-dir' : undefined) })
    },

    /** MARKET-HEALTH-01：只读体检入口（GET）。整合宿主 /installed 同源信息、目录缓存、待重启与近期结构化摘要。 */
    async health(req, res) {
      const manager = managerOf(ctx)
      const managerAvailable = manager !== null && hasMethod(manager, 'listBundles')
      let rawBundles = []
      let rawPlugins = []
      let bundlesError = false
      let pluginsError = false
      if (managerAvailable) {
        try {
          const r = await manager.listBundles()
          if (!Array.isArray(r)) throw new Error('listBundles-non-array')
          rawBundles = r
        } catch {
          bundlesError = true
        }
        if (hasMethod(manager, 'listPlugins')) {
          try {
            const p = await manager.listPlugins()
            if (!Array.isArray(p)) throw new Error('listPlugins-non-array')
            rawPlugins = p
          } catch { pluginsError = true }
        } else {
          pluginsError = true
        }
      }
      const loaded = await catalog.ensure().catch(() => ({ ok: false }))
      const items = loaded.ok ? loaded.cache.plugins : []
      const projectedBundles = rawBundles.map((raw) => ({
        ...projectBundle(raw, manager),
        manifestWarnings: bundleManifestWarnings(optionalText(raw?.name) ?? '')
      }))
      const joined = joinBundles(projectedBundles, items)
      const hi = hostInfo(ctx)
      const recentOps = opSummaryStore !== null ? (await opSummaryStore.read()).items : []
      const report = evaluateHealth({
        managerAvailable,
        bundlesError,
        pluginsError,
        bundles: joined,
        plugins: rawPlugins.map((p) => ({ entryId: optionalText(p?.entryId), fiberPhase: optionalText(p?.fiberPhase) })),
        catalog: { available: loaded.ok === true, stale: loaded.revalidating === true || loaded.cache?.stale === true },
        pendingRestart: restartPending.names,
        recentOps,
        profile: hi.profile,
        hostVersion: hi.dsh,
        checkedAt: new Date().toISOString()
      })
      // manifestWarnings 只把明确的声明错误归入 warning 级事实提示（非阻断故障）
      for (const b of joined) {
        if (Array.isArray(b.manifestWarnings) && b.manifestWarnings.length > 0 && b.enabled === true && b.error) {
          report.findings.push({ code: 'manifest-warning', severity: 'warn', package: b.name, evidence: String(b.manifestWarnings[0]).slice(0, 160), suggestion: '在官方插件详情查看该包 manifest 警告。', fixableHere: false })
        }
      }
      sendJson(res, 200, {
        ok: true,
        health: report,
        recentOps: recentOps.slice(0, 20).map((op) => ({ ...op })),
        summaryWarning: opSummaryStore !== null ? opSummaryStore.warning() : null
      })
    },

    /**
     * MARKET-EXPORT-01：导出当前第三方插件清单（只读，不联网、不导出配置/凭据/路径）。
     */
    async exportManifest(req, res) {
      const manager = managerOf(ctx)
      if (!hasMethod(manager, 'listBundles')) {
        sendError(res, 502, 'manager-unavailable', { message: '宿主 pluginManager 不可用，无法导出清单。' })
        return
      }
      try {
        const raw = await manager.listBundles()
        if (!Array.isArray(raw)) throw new Error('listBundles-non-array')
        const projected = raw.map((b) => projectBundle(b, manager))
        const manifest = buildManifest(projected, hostInfo(ctx).dsh)
        sendJson(res, 200, { ok: true, manifest })
      } catch (error) {
        sendError(res, 500, 'internal', { message: '读取已安装列表失败：' + redact(describe(error), { maxChars: 200 }) })
      }
    },

    /** MARKET-EXPORT-01：导入清单只读比对（不安装、不降级、不卸载、不改宿主配置、不 fetch 清单里的任何 URL）。 */
    async compareManifest(req, res) {
      if (!requireSameOrigin(req, res)) return
      const manager = managerOf(ctx)
      if (!hasMethod(manager, 'listBundles')) {
        sendError(res, 502, 'manager-unavailable')
        return
      }
      const body = await readJsonObject(req, res)
      if (body.ok !== true) return
      const parsed = parseManifestInput(body.value.manifest !== undefined ? body.value.manifest : body.value)
      if (parsed.ok !== true) {
        sendError(res, parsed.code === 'too-large' ? 413 : 400, parsed.code, { message: parsed.message })
        return
      }
      let rawBundles = []
      try {
        const r = await manager.listBundles()
        if (!Array.isArray(r)) throw new Error('listBundles-non-array')
        rawBundles = r.map((b) => projectBundle(b, manager))
      } catch (error) {
        sendError(res, 500, 'internal', { message: '读取当前已安装列表失败：' + redact(describe(error), { maxChars: 200 }) })
        return
      }
      const loaded = await catalog.ensure()
      const catOk = loaded.ok === true
      const joined = joinBundles(rawBundles, catOk ? loaded.cache.plugins : [])
      const comparison = compareManifest(parsed.manifest, joined, catOk ? loaded.cache.plugins : [], catOk)
      sendJson(res, 200, {
        ok: true,
        duplicatesIgnored: parsed.duplicates,
        catalogAvailable: catOk,
        comparison
      })
    },

    /** 入口偏好：GET 读、POST 写（含最后一扇门保护）。 */
    async marketPrefs(req, res) {
      if (String(req.method ?? 'GET').toUpperCase() === 'POST') {
        if (!requireSameOrigin(req, res)) return
        const body = await readJsonObject(req, res)
        if (body.ok !== true) return
        const patch = {}
        if (typeof body.value.pluginsTab === 'boolean') patch.pluginsTab = body.value.pluginsTab
        if (typeof body.value.sidebarEntry === 'boolean') patch.sidebarEntry = body.value.sidebarEntry
        if (body.value.channel === null || body.value.channel === '') patch.channel = null
        else if (typeof body.value.channel === 'string') patch.channel = body.value.channel
        const result = await marketPrefsStore.write(patch)
        if (result.ok !== true) {
          sendError(res, 400, 'bad-request', { code: result.code ?? 'last-door-closed', message: result.message, hint: '至少要保留一个市场入口。' })
          return
        }
        if (typeof selfUpdate.reset === 'function') selfUpdate.reset()
        sendJson(res, 200, { ok: true, marketPrefs: result.value })
        return
      }
      sendJson(res, 200, { ok: true, marketPrefs: await marketPrefsStore.read() })
    },

    /** 契约 §2.1 */
    async status(req, res) {
      const manager = managerOf(ctx)
      const available = hasMethod(manager, 'listBundles')
      let registries = null
      if (available && hasMethod(manager, 'registries')) {
        try {
          registries = projectRegistries(await manager.registries())
        } catch (error) {
          console.warn(`[${PLUGIN_NAME}] 读取 registries 失败：${describe(error)}`)
          registries = null
        }
      }
      // 契约 §2.1：本端点绝不发起网络请求，只读内存快照。
      // /status 是 UI 首屏第一跳，回答「有没有 pluginManager」不该付出一次抓取的等待。
      const cache = catalog.peek()
      sendJson(res, 200, {
        ok: true,
        marketPrefs: await marketPrefsStore.read(),
        plugin: { name: PLUGIN_NAME, version: PLUGIN_VERSION },
        host: hostInfo(ctx),
        manager: { available, registries },
        // 一键重启能不能用，必须**提前**告诉客户端：这个判定取决于部署环境
        // （systemd / 桌面壳 / 调试器，见 restart-policy.js），不可用时让用户先看到
        // 「重启 DSH」按钮、点完才报错，代价不只是白点一次——那类环境里真的执行
        // 重启会把服务/应用杀掉且不会自己回来。
        // 与 POST /restart 用同一个 restartDecision，两处不会漂移。
        restart: restartStatus(req),
        // 待重启项：宿主半的模块级记账（刷新页面不丢）。见 noteRestartFromResult 的推理。
        pendingRestart: restartPendingSnapshot(),
        // 本进程热挂载着的包。客户端据此把「已装好、正在跑」和「等重启」分开显示，
        // 也让页面刷新后仍能看到这次会话里热挂载过什么。
        hotMounts: listHotMounts(),
        catalog:
          cache === null
            ? null
            : {
                source: cache.source,
                count: cache.count,
                updated: cache.updated,
                fetchedAt: cache.fetchedAt,
                stale: cache.stale === true,
                error: cache.error ?? null,
                // OPT-2：SWR 后台刷新是否正在进行（前端可据此显示「后台正在更新目录」）。
                refreshing: typeof catalog.refreshing === 'function' ? catalog.refreshing() === true : false
              }
      })
    },

    /** 契约 §2.2 */
    async catalog(req, res, url) {
      const params = url.searchParams
      const query = pickQueryText(params, 'query', { maxLength: 128 })
      if (query.ok !== true) return invalidQuery(res, query)
      const category = pickQueryText(params, 'category', { maxLength: 64 })
      if (category.ok !== true) return invalidQuery(res, category)
      const source = pickQueryEnum(params, 'source', ['all', 'npm', 'git', 'tarball', 'unknown'], 'all')
      if (source.ok !== true) return invalidQuery(res, source)
      const sort = pickQueryEnum(params, 'sort', SORT_VALUES, query.value ? 'relevance' : 'top')
      if (sort.ok !== true) return invalidQuery(res, sort)
      const page = pickQueryInt(params, 'page', { min: 1, fallback: 1 })
      if (page.ok !== true) return invalidQuery(res, page)
      const pageSize = pickQueryInt(params, 'pageSize', { min: 1, max: 100, fallback: 24 })
      if (pageSize.ok !== true) return invalidQuery(res, pageSize)
      const installed = pickQueryFlag(params, 'installed')
      if (installed.ok !== true) return invalidQuery(res, installed)
      const updates = pickQueryFlag(params, 'updates')
      if (updates.ok !== true) return invalidQuery(res, updates)

      // 参数全部校验完再抓取：参数写错时不该先等一次网络。
      const cache = await requireCatalog(res)
      if (cache === null) return

      const { bundles, available } = await listBundlesSafe()
      const joined = joinInstalled(cache.plugins, bundles)
      const filtered = filterPlugins(joined, {
        query: query.value,
        category: category.value,
        source: source.value,
        relevance: sort.value === 'relevance',
        installedOnly: installed.value,
        updatesOnly: updates.value
      })
      const sorted = sort.value === 'relevance' && query.value?.trim()
        ? filtered : sortPlugins(filtered, sort.value === 'relevance' ? 'top' : sort.value)
      const pageInfo = paginate(sorted, page.value, pageSize.value)

      sendJson(res, 200, {
        ok: true,
        catalog: {
          count: cache.count,
          filtered: filtered.length,
          updated: cache.updated,
          fetchedAt: cache.fetchedAt,
          source: cache.source,
          stale: cache.stale === true,
          // 客户端就靠这个显示「目录过期」横幅的**原因**；不带它的话横幅永远写「原因未知」
          // （发现页加载后 staleSource 优先取这个对象，而不是 /status 那份）。
          error: cache.error ?? null
        },
        page: {
          page: pageInfo.page,
          requestedPage: pageInfo.requestedPage,
          pageSize: pageInfo.pageSize,
          total: pageInfo.total,
          pages: pageInfo.pages
        },
        categories: cache.categories,
        installedKnown: available,
        items: pageInfo.items
      })
    },

    /** 契约 §2.3 */
    async installed(req, res) {
      const manager = managerOf(ctx)
      if (!hasMethod(manager, 'listBundles')) {
        sendJson(res, 200, { ok: true, bundles: [], plugins: [], manager: { available: false } })
        return
      }
      let rawBundles
      let rawPlugins
      try {
        const [bundles, plugins] = await Promise.all([
          manager.listBundles(),
          hasMethod(manager, 'listPlugins') ? manager.listPlugins() : Promise.resolve([])
        ])
        rawBundles = Array.isArray(bundles) ? bundles : []
        rawPlugins = Array.isArray(plugins) ? plugins : []
      } catch (error) {
        sendError(res, 500, 'internal', {
          message: '读取已安装列表失败。',
          hint: `宿主 pluginManager 报错：${describe(error)}；稍后重试，或看宿主日志。`
        })
        return
      }

      const loaded = await catalog.ensure()
      const catalogItems = loaded.ok === true ? loaded.cache.plugins : []
      const rawJoined = joinBundles(rawBundles.map((raw) => {
        const projected = projectBundle(raw, manager)
        return { ...projected, manifestWarnings: bundleManifestWarnings(projected.name) }
      }), catalogItems)
      const snoozeDoc = snoozeStore !== null ? await snoozeStore.read() : { schemaVersion: 1, items: [] }
      const snapshot = loaded.ok ? loaded.cache : null
      // 目录未收录的 registry 插件：不能只凭目录 join 的 latest=null 就报「无法确认版本」，
      // 用宿主 listVersions 查 registry（有界缓存、并发上限 2、短超时）核实最新版本。
      const probeMap = await resolveUnlistedRegistryVersions(manager, rawJoined, snapshot !== null)
      const bundles = rawJoined.map((b) => {
        const extra = probeMap.get(b.name)
        const merged = extra
          ? { ...b, latest: extra, updateAvailable: false, latestSource: 'registry' }
          : b
        return {
          ...merged,
          packageIdentity: packageIdentityOf(merged),
          updateSnoozed: isSnoozed(snoozeDoc, merged, merged.latest)
        }
      })
      sendJson(res, 200, {
        ok: true,
        catalog: {
          available: snapshot !== null,
          stale: snapshot?.stale === true || loaded.revalidating === true,
          fetchedAt: snapshot?.fetchedAt ?? null,
          error: loaded.ok ? snapshot.error ?? null : loaded.code,
          // 只在目录可用时统计「确实查不到版本」的包；目录整体不可用已由 available:false 表达。
          unknown: snapshot === null ? 0 : bundles.filter((bundle) => bundle.update && bundle.latestSource !== 'registry' && compareVersions(bundle.version, bundle.latest) === null).length
        },
        installedCount: bundles.filter(isProfilePackage).length,
        actionableUpdateCount: bundles.filter((b) => b.updateAvailable === true && b.updateSnoozed !== true).length,
        bundles,
        plugins: rawPlugins.map((plugin) => projectPlugin(plugin, rawBundles))
      })
    },

    /**
     * 契约 §2.4 —— **异步**安装（v1.3.5）。
     *
     * 分两段：**校验**在前台（同步走完，参数/目录/重名/不可装等 4xx 照旧当场返回），
     * **真正的安装**进作业队列（`lib/install-jobs.js`），立刻回 `202 { job }`。
     *
     * 为什么这么切：宿主的 `installBundle` 本来就登记 requestId 立即返回
     * （见 install-jobs.js 的模块注释），慢的是 pnpm 那几分钟。把它留在 HTTP 里
     * 等于让用户盯着一个挂起的请求；而校验是毫秒级的、且错误码有明确语义，留前台更诚实
     * ——用户输错了包名不该先进队列再失败。
     *
     * 兼容：客户端不带 `async:true` 时**仍然等到底**（老客户端/第三方调用方行为不变），
     * 带 `async:true` 才是「立刻回 jobId」。默认不开异步，是因为这是**接口形状的变化**，
     * 不该让不知道它的调用方突然收到 202。
     */
    /** 契约 §2.12（MARKET-TRUST-01）—— **点击时的安装/更新预览**（POST /plugin-manager-inspect 式 */
    async targetPreview(req, res) {
      if (!requireSameOrigin(req, res)) return
      const body = await readJsonObject(req, res)
      if (body.ok !== true) return
      const payload = body.value
      const manager = managerOf(ctx)
      const cache = await requireCatalog(res)
      if (cache === null) return
      const resolved = resolveCatalogTarget(cache.plugins, {
        id: optionalText(payload.id),
        name: optionalText(payload.name),
        spec: optionalText(payload.spec)
      })
      if (resolved.ok !== true) {
        sendError(res, resolved.code === 'ambiguous' ? 409 : 400, resolved.code === 'ambiguous' ? 'ambiguous' : 'not-in-catalog', {
          message: resolved.message
        })
        return
      }
      const item = resolved.item
      const target = resolved.target
      const fingerprintValue = targetFingerprint(item)
      const kind = payload.kind === 'update' ? 'update' : 'install'
      const risk = riskStatusOf(item)
      const canInspect = hasMethod(manager, 'inspect')
      let inspectResult = { state: canInspect ? 'skipped' : 'unsupported' }
      if (canInspect && target.spec !== null) {
        // 只用目录条目的 spec 去问宿主；不把客户端给的任何 URL/registry 透传进去。
        const probeSpec = target.npm !== null && target.npmVersion !== null ? target.npm + '@' + target.npmVersion : target.spec
        try {
          const raw = await manager.inspect(probeSpec)
          inspectResult = projectInspect(raw, target)
        } catch (error) {
          inspectResult = { state: 'failed', reason: redact(describe(error), { maxChars: 300 }) }
        }
      }
      sendJson(res, 200, {
        ok: true,
        preview: {
          kind,
          id: item.id,
          name: item.name,
          owner: item.owner,
          version: target.version,
          installedVersion: optionalText(payload.installedVersion) ?? null,
          sourceKind: target.kind,
          source: publicSourceOf(target),
          npm: target.npm,
          npmVersion: target.npmVersion,
          repo: target.repo === null ? null : target.repo.repoKey,
          path: target.repo?.path ?? null,
          commit: target.commit,
          risk,
          inspect: inspectResult,
          fingerprint: fingerprintValue,
          via: resolved.via
        }
      })
    },

    async install(req, res) {
      if (!requireSameOrigin(req, res)) return
      const manager = managerOf(ctx)
      const body = await readJsonObject(req, res)
      if (body.ok !== true) return
      const payload = body.value
      // install 需要 installBundle；update 优先走官方 updateBundle（无 updateBundle 时 runInstallJob 会拒绝降级）。
      const hasCapability = payload.kind === 'update'
        ? (hasMethod(manager, 'updateBundle') || hasMethod(manager, 'installBundle'))
        : hasMethod(manager, 'installBundle')
      if (!hasCapability) {
        sendError(res, 502, 'manager-unavailable')
        return
      }
      const requestedName = optionalText(payload.name)
      const requestedSpec = optionalText(payload.spec)
      const requestedId = optionalText(payload.id)
      if (requestedName === null && requestedSpec === null && requestedId === null) {
        sendError(res, 400, 'bad-request', {
          message: '缺少 id、name 或 spec。',
          hint: '至少给出目录 id，或直接给出目录里的 name/spec。'
        })
        return
      }

      const cache = await requireCatalog(res)
      if (cache === null) return
      const items = cache.plugins

      // 与其他入口共用同一个纯函数：目录 ID / 规范化 npm 名 / Git 仓库身份（含子目录与完整 commit）/ 目录 spec。
      const resolved = resolveCatalogTarget(items, { id: requestedId, name: requestedName, spec: requestedSpec })
      if (resolved.ok !== true) {
        if (resolved.code === 'ambiguous') {
          sendError(res, 400, 'bad-request', {
            message: `目录里有多个插件匹配这个请求，无法确定要安装哪一个。`,
            hint: '用目录里的 id（owner/name）或 spec 重试；市场不猜。'
          })
          return
        }
        sendError(res, 400, resolved.code === 'not-in-catalog' ? 'not-in-catalog' : 'bad-request', {
          message: resolved.message
        })
        return
      }
      const hit = resolved.item
      if (hit.spec === null) {
        sendError(res, 400, 'not-in-catalog', {
          message: '这个条目没有可安装的 npm 包或仓库地址。',
          hint: '打开它的目录页，按作者给出的方式安装。'
        })
        return
      }
      const target = resolved.target
      // 确认快照校验：客户端在预览后提交时带回指纹；目录在两步之间变了（版本/来源/扫描记录）→ 409，必须重新确认。
      const confirm = payload.confirmTarget
      if (confirm !== null && typeof confirm === 'object') {
        const current = targetFingerprint(hit)
        if (JSON.stringify(current) !== JSON.stringify(confirm)) {
          sendError(res, 409, 'target-changed', {
            message: '确认之后目录里这条插件的信息变了，已拒绝按旧确认安装。',
            hint: '重新点一次安装/更新，核对新的来源与版本后再确认。'
          })
          return
        }
      }
      // MARKET-INDEX-01（预构建包安全边界）：目录 tarball 预构建包目前仅有 HTTPS+后缀检查（safeTarball），
      if (target.kind === 'tarball') {
        sendError(res, 400, 'not-in-catalog', {
          message: '预构建压缩包（tarball）来源未经完整性核验，市场不直接安装。',
          hint: '请打开该项目发布页核对来源与校验和，或使用宿主官方插件管理器安装。'
        })
        return
      }
      // 可信目标必须带一个目录侧确定的身份；未知形态不自动安装。
      if (target.kind === 'unknown') {
        sendError(res, 400, 'not-in-catalog', {
          message: '无法确认这条目录项的可信安装来源，已拒绝安装。',
          hint: '打开它的目录页，按作者给出的方式安装。'
        })
        return
      }
      // 显式 spec 只是查询键：安装 spec 一律取目录条目自己的（hit.spec），不用客户端传来的字符串。
      let spec = hit.spec
      spec = pinnedNpmSpec(hit, spec)
      // 更新由 runInstallJob 优先交给官方 pluginManager.updateBundle（server 0.2.2+）；
      // 旧宿主没有 updateBundle 时才退回 installBundle。spec 不再被改写成 tarball URL——
      // 那样会写死 registry.npmjs.org、绕过用户配置的镜像源，还会让 profile 依赖
      // 脱离 registry 更新轨道（见审计报告 P0-1）。
      const kind = optionalText(payload.kind) === 'update' ? 'update' : 'install'

      const approvedBuilds = Array.isArray(payload.approvedBuilds)
        ? payload.approvedBuilds.filter((entry) => typeof entry === 'string' && entry !== '')
        : []

      // 作业键：同一个包只排一次队（重复点「安装」返回同一个作业，不重复跑 pnpm）。
      // 用目录条目的 id 而不是 spec：同一条目可能被 spec/name 两种方式提交。
      const jobKey = optionalText(hit?.id) ?? requestedName ?? spec

      const jobInput = {
        key: jobKey,
        catalogId: optionalText(hit?.id) ?? undefined,
        catalogFingerprint: JSON.stringify(targetFingerprint(hit)),
        expectedInstalledVersion: optionalText(payload.previousVersion) ?? optionalText(payload.expectedInstalledVersion) ?? undefined,
        skipIfChanged: payload.skipIfChanged === true,
        name: requestedName ?? jobKey,
        bundleName: hit?.npm ?? requestedName ?? undefined,
        label: hit?.name ?? requestedName ?? jobKey,
        // npm 名与目录版本要随作业带上：verifyActivation 的候选身份与版本回读期望
        // 都取自**目录**（用户点的就是目录那条），而作业在后台跑时已经没有那个请求了。
        npm: optionalText(hit?.npm) ?? undefined,
        expectedVersion: optionalText(hit?.version) ?? undefined,
        // MARKET-TRUST-01：已确认的 npm 身份与精确版本，宿主支持时传给 installBundle 做加载前拒绝。
        expectedNpm: target.kind === 'npm' ? target.npm : null,
        expectedNpmVersion: target.kind === 'npm' ? target.npmVersion : null,
        repoIdentity: target.kind === 'git' ? target.repo : null,
        spec,
        kind,
        requestId: optionalText(payload.requestId) ?? undefined,
        approvedBuilds
      }

      // N6 / 发版复查：git 来源更新（bundle.update === 'git'）走官方 updateBundle(name, version, { spec })。
      // spec 由服务端已核验的目录目标（仓库 + 子目录 + 完整 commit）生成，不沿用客户端旧列表里的 commit。
      if (kind === 'update' && !jobInput.npm) {
        const wantedRepo = target.kind === 'git' ? target.repo : parseRepoIdentity(hit.url ?? hit.spec ?? '')
        const commit = target.commit !== null ? target.commit : (wantedRepo?.commit ?? '')
        if (!/^[0-9a-f]{40}$/i.test(commit) || wantedRepo === null) {
          sendError(res, 400, 'invalid-spec', {
            message: 'Git 更新需要目录中同一仓库的完整提交地址。',
            hint: '目录条目未给出完整 40 位提交哈希，或来源无法确认。'
          })
          return
        }
        const pathSuffix = wantedRepo.path !== null ? '&path:' + wantedRepo.path : ''
        const derivedGitSpec = 'https://' + wantedRepo.host + '/' + wantedRepo.owner + '/' + wantedRepo.repo + '#' + commit.toLowerCase() + pathSuffix
        if (!pinnedGitSpec(derivedGitSpec)) {
          sendError(res, 400, 'invalid-spec', { message: '目录 Git 地址无法生成合法的固定提交 spec。' })
          return
        }
        // 客户端若带了 gitSpec，必须与目录已核验目标 commit 完全一致（拒绝旧列表 commit 或异仓库/异子目录）。
        const requestedGitSpec = optionalText(payload.gitSpec)
        if (requestedGitSpec !== null) {
          const askedRepo = pinnedGitSpec(requestedGitSpec) !== null ? parseRepoIdentity(requestedGitSpec) : null
          if (askedRepo === null || !sameRepoIdentity(wantedRepo, askedRepo)) {
            sendError(res, 400, 'invalid-spec', {
              message: 'Git 更新需要目录中同一仓库的完整提交地址。',
              hint: '请使用目录里同一个仓库与同一子目录下的地址。'
            })
            return
          }
          if (askedRepo.commit !== commit.toLowerCase()) {
            sendError(res, 409, 'target-changed', {
              message: '请求携带的 Git 提交与当前目录目标提交不一致，已拒绝按旧提交更新。',
              hint: '刷新可更新列表后重新确认来源预览。'
            })
            return
          }
        }
        jobInput.gitSpec = derivedGitSpec
        jobInput.spec = derivedGitSpec
      }

      // 兼容路径：不显式要异步就等到底（行为与 v1.3.4 完全一致）。
      if (payload.async !== true) {
        const outcome = await runInstallJob(jobInput)
        if (outcome.ok !== true) {
          sendChangeResult(res, outcome.payload, 'install', null, null)
          return
        }
        sendChangeResult(res, outcome.payload, 'install', outcome.activation, outcome.hot)
        return
      }

      const submitted = jobs.submit(jobInput)
      if (submitted.ok !== true) {
        sendError(res, submitted.code === 'too-many-jobs' ? 429 : 400, submitted.code ?? 'bad-request', {
          message: submitted.message
        })
        return
      }
      // 状态码要如实反映「这次受理了什么」：
      //   202 Accepted  = 真的**新**起了一个作业（还没装完，去追）；
      //   200 OK        = 没有新起作业——要么已经在队列里（deduped），
      //                   要么刚装好过（alreadyDone）。把它也说成「已受理」是撒谎，
      //                   客户端会以为又要等一轮。
      sendJson(res, submitted.deduped === true ? 200 : 202, {
        ok: true,
        async: true,
        job: submitted.job,
        deduped: submitted.deduped === true,
        // 「刚装好过」与「已经在队列里」是两件不同的事，客户端要说不一样的话：
        // 前者是「已经是这个版本了」，后者是「正在装，别催」。
        alreadyDone: submitted.alreadyDone === true
      })
    },

    /**
     * 契约 §2.11 —— 安装作业列表。
     *
     * `active` 是未完成的（queued/running，按提交顺序），`finished` 是已结束的（新→旧）。
     * 客户端首屏、轮询、刷新页面恢复都读它。
     */
    async installJobs(req, res) {
      const list = jobs.list()
      sendJson(res, 200, { ok: true, ...list })
    },

    /** P0-2：导出脱敏诊断信息（纯只读、已脱敏）。 */
    async installJobDiagnostics(req, res, url) {
      const id = optionalText(url?.searchParams?.get('id'))
      sendJson(res, 200, { ok: true, text: buildDiagnosticsText(id ?? undefined) })
    },

    /**
     * 契约 §2.11 —— 取消一个安装作业。
     *
     * 排队中的能立刻取消；正在跑的只能**转达**宿主（`cancelInstall`），
     * 宿主可能回 `too-late`（应用阶段已开始）——那时如实回 `too-late`，不假装成功。
     */
    async cancelInstallJob(req, res) {
      if (!requireSameOrigin(req, res)) return
      const body = await readJsonObject(req, res)
      if (body.ok !== true) return
      const id = optionalText(body.value.id)
      if (id === null) {
        sendError(res, 400, 'bad-request', { message: '缺少 id。', hint: '给出要取消的作业 id。' })
        return
      }
      const manager = managerOf(ctx)
      const cancelJob = hasMethod(manager, 'cancelInstall')
        ? (requestId) => manager.cancelInstall(requestId)
        : null
      const verdict = await jobs.cancel(id, cancelJob)
      if (verdict.ok !== true) {
        // 作业已经结束不是错误，是「没什么可取消的」——用 200 + 状态说清，
        // 让客户端把这一条从队列里拿掉而不是弹一个失败。
        if (verdict.code === 'job-finished') {
          sendJson(res, 200, { ok: true, status: 'already-finished', job: verdict.job })
          return
        }
        // N7：removing / restoring 阶段不可中断——不是失败，是明确拒绝并说明原因。
        if (verdict.code === 'cancel-not-allowed') {
          sendJson(res, 200, { ok: true, status: 'not-cancellable', message: verdict.message, job: verdict.job })
          return
        }
        sendError(res, verdict.code === 'job-not-found' ? 404 : 502, verdict.code ?? 'cancel-failed', {
          message: verdict.message
        })
        return
      }
      sendJson(res, 200, { ok: true, status: verdict.status, job: verdict.job })
    },

    /** 契约 §2.5 */
    async remove(req, res) {
      if (!requireSameOrigin(req, res)) return
      const manager = managerOf(ctx)
      if (!hasMethod(manager, 'removeBundle')) {
        sendError(res, 502, 'manager-unavailable')
        return
      }
      const body = await readJsonObject(req, res)
      if (body.ok !== true) return
      const name = optionalText(body.value.name)
      if (name === null) {
        sendError(res, 400, 'bad-request', { message: '缺少 name。', hint: '给出要卸载的 bundle 名。' })
        return
      }
      if (name.toLowerCase() === PLUGIN_NAME) {
        sendError(res, 400, 'not-allowed', {
          message: `市场不能卸载自己，请在终端执行 dsh plugin --profile ${profileName(ctx)} remove ${PLUGIN_NAME}`,
          hint: '卸载后这个市场页面也会一起消失；在终端里做才能看到完整输出。'
        })
        return
      }

      let result
      try {
        result = await manager.removeBundle(name)
      } catch (error) {
        sendError(res, 502, 'remove-failed', {
          message: '卸载调用失败。',
          hint: `宿主 removeBundle 抛错：${describe(error)}；看宿主日志后重试。`
        })
        return
      }
      if (isReadOnlyResult(result)) {
        sendError(res, 400, 'not-allowed', {
          message: '这个包由宿主基础设施管理，不能在这里卸载。',
          hint: '它是当前 profile 的组成部分；用 dsh plugin 命令行处理。'
        })
        return
      }
      // 热挂载过的包：先从运行中的组合里摘掉，再去报告宿主的结果。
      // 顺序是有意的——卸载已经成功、但热卸载没落地的组合不该被说成「卸载失败」，
      // 热卸载没成功只是意味着「它从下一次启动起不再加载」（见 hot-mount.js）。
      // 判定必须大小写不敏感：`installed` 里记录的名字与热挂载时的键不保证一致。
      let unmounted = null
      if (isHotMounted(name)) unmounted = (await hotUnmount(name)) === true
      sendChangeResult(res, result, 'remove', undefined, unmounted === null ? undefined : { attempted: true, ok: unmounted, reason: null })
    },

    /** 契约 §2.6 */
    async toggle(req, res) {
      if (!requireSameOrigin(req, res)) return
      const manager = managerOf(ctx)
      const body = await readJsonObject(req, res)
      if (body.ok !== true) return
      const payload = body.value
      const name = optionalText(payload.name)
      const id = optionalText(payload.id)
      if (typeof payload.enabled !== 'boolean') {
        sendError(res, 400, 'bad-request', {
          message: 'enabled 必须是 true 或 false。',
          hint: '带上 enabled: true / false 再提交一次。'
        })
        return
      }
      if (name === null && id === null) {
        sendError(res, 400, 'bad-request', {
          message: '缺少 name 或 id。',
          hint: '按 bundle 开关用 name，按插件条目开关用 id。'
        })
        return
      }

      let result
      try {
        if (name !== null) {
          if (!hasMethod(manager, 'setBundleEnabled')) {
            sendError(res, 502, 'manager-unavailable')
            return
          }
          result = await manager.setBundleEnabled(name, payload.enabled)
        } else {
          if (!hasMethod(manager, 'setPluginEnabled')) {
            sendError(res, 502, 'manager-unavailable')
            return
          }
          result = await manager.setPluginEnabled(id, payload.enabled)
        }
      } catch (error) {
        sendError(res, 502, 'toggle-failed', {
          message: '开关调用失败。',
          hint: `宿主报错：${describe(error)}；看宿主日志后重试。`
        })
        return
      }

      if (isReadOnlyResult(result)) {
        sendError(res, 400, 'not-allowed', {
          message: '这个条目由宿主基础设施管理，不能在市场里开关。',
          hint: '用 dsh plugin 命令行，或改 profile 的 bundle 配置。'
        })
        return
      }

      const value = result !== null && typeof result === 'object' ? result : {}
      let error = projectChangeError(value.error)
      const application = optionalText(value.application) ?? 'failed'
      // 开关也可能是 restart-required（宿主没有 HMR 时）——同样要记账，
      // 否则刷新页面后这条待重启提示也会丢。
      noteRestartFromResult(value, name ?? id)
      const ok = changeResultOk({
        application,
        hasError: error !== null,
        pendingCount: 0,
        confirmed: optionalText(value.application) !== null || error !== null
      })
      // 与 sendChangeResult 同一套：认不出来的 application 不算成功，
      // 而且要说清「是市场读不懂」而不是丢一句内部错误。
      if (ok === false && error === null && !CHANGE_APPLICATIONS.has(application)) {
        error = unreadableApplicationError(application, 'toggle')
      }
      sendJson(res, 200, {
        // 与 sendChangeResult 用**同一条规则**：只看 error 会把 `application:'failed'`
        // 且不带 error 的一次失败开关报成 ok:true。
        ok,
        changed: value.changed === true,
        application,
        enabled: value.enabled === undefined ? payload.enabled : value.enabled === true,
        error,
        warnings: warningsOf(value)
      })
    },

    /** 契约 §2.7 */
    async refresh(req, res) {
      if (!requireSameOrigin(req, res)) return
      const result = await catalog.refresh()
      if (result.ok !== true) {
        sendError(res, result.status ?? 502, result.code, { message: result.message, hint: result.hint })
        return
      }
      sendJson(res, 200, {
        ok: true,
        count: result.cache.count,
        fetchedAt: result.cache.fetchedAt,
        source: result.cache.source
      })
    },

    /**
     * 契约 §2.8/§2.9：市场自身的更新通道。
     *
     * GET 与 POST 必须合并成**一个** handler：路由表以 path 为键（见 http.js createRouteTable），
     * 同一路径注册两次会让后一次覆盖前一次，GET 就永远拿到 405——这条是实测撞出来的，别拆回去。
     */
    async selfUpdate(req, res, url) {
      if (String(req.method ?? 'GET').toUpperCase() === 'POST') return applySelfUpdate(req, res)
      return checkSelfUpdate(req, res, url)
    },

    /**
     * 契约 §2.10：重启助手。
     *
     * 先 spawn 一个 detached 的等待助手，**拿到 pid 才回 200**，然后延迟
     * RESTART_EXIT_DELAY_MS 让响应落地，最后自己退出。助手等进程真的死掉再用原来的
     * 命令行拉起（见 restart.js / restart-helper.cjs）。任何一步失败都只报错、不退出——
     * 「先退出再说」会把用户留在一个没人拉起来的死进程后面。
     */
    async restart(req, res) {
      if (!requireSameOrigin(req, res)) return
      // 进程控制比一般写操作更严：除同源之外还要**直连回环**（转发来的不算用户本人），
      // 且 Host 必须是回环权威（DNS rebinding 页面能经由自己的域名打到 127.0.0.1，
      // 此时地址证明不了什么，Host 才是伪造不了的那一项）。见 restart-policy.js。
      // 这条围墙与 /status 的 restart.reachable 预测共用 directLoopbackRequest，
      // 所以「横幅说能点、点了却 403」这种两处漂移不会发生。
      if (!trustedRestartRequest(req)) {
        sendError(res, 403, 'cross-origin', {
          hint: '一键重启只接受本机页面直接发起的请求（不经反向代理）。'
            + '若你在反代后面用 DSH，请用部署工具自己的重启方式。'
        })
        return
      }
      const outcome = spawnRestartHelper({ config })
      if (outcome.ok !== true) {
        // 两种原因分开报，因为**下一步动作不同**：`restart-unsupported` 是
        // 「这个环境里一键重启不可能成功」（桌面壳 → 关窗重开；systemd → systemctl
        // restart；调试器 → 先断开调试器），`restart-failed` 才是「这次没起起来，可以再试」。
        const code = outcome.code === 'desktop-managed' || outcome.code === 'restart-not-allowed'
          ? 'restart-unsupported'
          : 'restart-failed'
        sendError(res, 409, code, { message: outcome.message, hint: outcome.hint })
        return
      }
      // **先排退出、再写响应**：两条都无害，但顺序上更稳——`sendJson` 同步写，退出在
      // RESTART_EXIT_DELAY_MS（900ms）之后，响应一定先落地；而万一写响应这一步抛错
      // （对已 end 过的 res 写会同步抛 ERR_STREAM_WRITE_AFTER_END），退出也已经安排好了。
      // 反过来写的话，那种异常会被外层 handler 吞掉（headersSent 分支），退出就永远不会安排，
      // 而 restart.js 已把 `requested` 置位——之后每次点击都回 `already:true` 并跳过安排。
      // （对已 destroy 的 socket 实测不抛错，所以这是一条防御性顺序，不是已复现的故障。）
      if (outcome.already !== true) {
        setTimeout(() => {
          process.exit(0)
        }, RESTART_EXIT_DELAY_MS)
      }
      sendJson(res, 200, {
        ok: true,
        pid: outcome.pid,
        already: outcome.already === true,
        delayMs: RESTART_EXIT_DELAY_MS
      })
    },

    /** N7：官方 plugin-manager/update-state 事件 → 更新对应作业的 phase。
     *  路由对象之外暴露给 apply() 用 ctx.on 订阅；事件形状为 `{ requestId, step }`。 */
   noteUpdateState(progress) {
     if (progress === null || typeof progress !== 'object') return false
     return jobs.notePhase(progress.requestId, progress.step)
    },

    /** P0-1/P0-2：官方 install-state / install-log 事件 → 队列 attempt 与脱敏日志缓冲。 */
    noteInstallState(progress) { jobs.noteInstallState(progress) },
    noteInstallLog(chunk) { jobs.noteInstallLog(chunk) },

    /** P0-2：导出某条作业或全部活动的脱敏诊断文本。 */
    exportDiagnostics(jobId) { return buildDiagnosticsText(jobId) }
  }

  /** 契约 §2.8：只读检查（会打一次网络，但有 10 分钟缓存）。 */
  async function checkSelfUpdate(req, res, url) {
    const force = pickQueryFlag(url.searchParams, 'force')
    if (force.ok !== true) return invalidQuery(res, force)
    const prefs = await marketPrefsStore.read()
    const result = await selfUpdate.check({ force: force.value === true, channel: prefs.channel || inferSelfUpdateChannel(PLUGIN_VERSION) })
    if (result.ok !== true) {
      sendError(res, 502, result.code ?? 'self-update-unavailable', {
        message: result.message,
        hint: result.hint ?? '',
        diagnostic: summarizeAttempts(result.attempts)
      })
      return
    }
    sendJson(res, 200, {
      ok: true,
      selfUpdate: {
        current: result.current,
        latest: result.latest,
        latestTag: result.latestTag,
        versionCode: result.versionCode,
        build: result.build,
        releasedAt: result.releasedAt,
        updateAvailable: result.updateAvailable === true,
        installable: result.installable === true,
        channel: result.channel,
        url: result.url,
        sha256: result.sha256,
        bytes: result.bytes,
        checkedAt: result.checkedAt
      }
    })
  }

  /** 契约 §2.9：应用自更新（走官方 pluginManager.updateBundle；失败时由宿主回装旧版）。 */
  async function applySelfUpdate(req, res) {
    if (!requireSameOrigin(req, res)) return
    const body = await readJsonObject(req, res)
    if (body.ok !== true) return
    const approvedBuilds = Array.isArray(body.value.approvedBuilds)
      ? body.value.approvedBuilds.filter((entry) => typeof entry === 'string' && entry !== '')
      : []
    const prefs = await marketPrefsStore.read()
    const result = await selfUpdate.apply({ approvedBuilds, channel: prefs.channel || inferSelfUpdateChannel(PLUGIN_VERSION) })
    if (result.ok !== true) {
      // 完整性/自证不过与「宿主装不上」要分开说：前者是拒绝安装，后者可以重试。
      const code = result.code ?? 'internal'
      // 更新失败但旧版已回装（N5.3）：这不是「什么都没发生」的通用失败，必须把
      // restored / restoreFailed 带给客户端，否则界面会显示「没有改动已生效」的安慰话。
      if (result.updated === false && (result.restored === true || result.restoreFailed === true)) {
        sendJson(res, 200, {
          ok: false,
          application: 'failed',
          from: result.from ?? null,
          to: result.to ?? null,
          requiresRestart: false,
          updated: false,
          restored: result.restored === true,
          ...(result.restoreFailed === true ? { restoreFailed: true } : {}),
          ...(typeof result.restoreApplication === 'string' ? { restoreApplication: result.restoreApplication } : {}),
          error: result.error ?? { code, message: result.message ?? '' },
          warnings: result.warnings ?? []
        })
        return
      }
      sendError(res, 502, code, {
        message: result.message,
        hint: code === 'self-update-integrity'
          ? '产物校验没通过，已拒绝安装。稍后重试；仍失败说明发布产物与清单不一致，请提 issue。'
          : code === 'manager-unavailable'
            ? '当前运行环境没有 pluginManager，更新只能走终端 dsh plugin。'
            : '稍后重试；也可在终端按 Release 页面的命令升级。'
      })
      return
    }
    // 自更新同样要记账：`to` 非空说明装上了新版本，但宿主进程还在跑旧代码——
    // 这正是桌面用户最需要那条横幅的场景（他没有一键重启按钮，只能关窗重开）。
    noteRestartFromResult(result, null)
    sendJson(res, 200, {
      ok: true,
      application: result.application,
      from: result.from ?? null,
      to: result.to ?? null,
      requiresRestart: result.requiresRestart === true,
      updated: result.updated === true,
      ...(result.restored === true ? { restored: true } : {}),
      ...(result.restoreFailed === true ? { restoreFailed: true } : {}),
      ...(typeof result.restoreApplication === 'string' ? { restoreApplication: result.restoreApplication } : {}),
      pendingRestart: restartPendingSnapshot(),
      pendingBuilds: result.pendingBuilds ?? [],
      tarball: result.tarball ?? null,
      bytes: result.bytes ?? null,
      warnings: result.warnings ?? []
    })
  }
}

/** 把每个源的失败原因压成一行诊断串，附在 502 的 diagnostic 里。 */
function summarizeAttempts(attempts) {
  if (!Array.isArray(attempts) || attempts.length === 0) return ''
  return attempts
    .map((attempt) => `${attempt.label ?? attempt.id ?? '源'}：${attempt.reason ?? '失败'}`)
    .join('；')
}

function buildRoutes(ctx, catalog, selfUpdate, config) {
  const handlers = createHandlers(ctx, catalog, selfUpdate, config)
  const routes = createRouteTable()
    .on(`${ROUTE_PREFIX}/status`, ['GET'], handlers.status)
    .on(`${ROUTE_PREFIX}/market-prefs`, ['GET', 'POST'], handlers.marketPrefs)
    .on(`${ROUTE_PREFIX}/update-snooze`, ['GET', 'POST'], handlers.updateSnooze)
    .on(`${ROUTE_PREFIX}/health`, ['GET'], handlers.health)
    .on(`${ROUTE_PREFIX}/export-manifest`, ['GET'], handlers.exportManifest)
    .on(`${ROUTE_PREFIX}/compare-manifest`, ['POST'], handlers.compareManifest)
    .on(`${ROUTE_PREFIX}/catalog`, ['GET'], handlers.catalog)
    .on(`${ROUTE_PREFIX}/installed`, ['GET'], handlers.installed)
    .on(`${ROUTE_PREFIX}/install`, ['POST'], handlers.install)
    .on(`${ROUTE_PREFIX}/install-preview`, ['POST'], handlers.targetPreview)
    .on(`${ROUTE_PREFIX}/install-jobs`, ['GET'], handlers.installJobs)
    .on(`${ROUTE_PREFIX}/install-jobs/cancel`, ['POST'], handlers.cancelInstallJob)
    .on(`${ROUTE_PREFIX}/install-jobs/diagnostics`, ['GET'], handlers.installJobDiagnostics)
    .on(`${ROUTE_PREFIX}/remove`, ['POST'], handlers.remove)
    .on(`${ROUTE_PREFIX}/toggle`, ['POST'], handlers.toggle)
    .on(`${ROUTE_PREFIX}/refresh`, ['POST'], handlers.refresh)
    .on(`${ROUTE_PREFIX}/self-update`, ['GET', 'POST'], handlers.selfUpdate)
    .on(`${ROUTE_PREFIX}/restart`, ['POST'], handlers.restart)
  // N7：返回路由表，同时把 handlers 挂在不可枚举属性上，供 apply() 订阅官方进度事件。
  Object.defineProperty(routes, '__handlers', { value: handlers, enumerable: false })
  return routes
}

export const name = PLUGIN_NAME
export const inject = ['webServer']

// N7：按官方规范导出 Config schema（Standard Schema 接口，供 Cordis resolveConfig
// 激活时校验，并被宿主 isNativeConfigSchema 识别为原生 Schemastery 配置）。
// 本地无 node_modules 的源码测试环境下包尚未安装：加载失败时不导出 Config，
// Cordis 的 resolveConfig 在没有 Config 时原样返回 config（与声明前行为完全一致）。
function loadConfigSchema() {
  try {
    const req = createRequire(import.meta.url)
    const mod = req('@deepseek-ai/schemastery')
    const Schema = mod && typeof mod.object === 'function' ? mod : mod?.default
    if (!Schema || typeof Schema.object !== 'function') return undefined
    return Schema.object({
      // 与 restart-policy.js 的 settings.allowRestart 读取保持一致：显式 false 关掉一键重启。
      allowRestart: Schema.boolean(),
      // 安装并发数：1–4，默认 1（代码里还有一层 Math.min(4, ...) 双保险）。
      installConcurrency: Schema.number().min(1).max(4).default(1)
    })
  } catch {
    return undefined
  }
}

export const Config = loadConfigSchema()

export function apply(ctx, config) {
  const webServer = resolveWebServer(ctx)
  const catalog = createCatalogCache()
  // managerOf 每次调用时再读：宿主服务可能比本插件晚注册（apply 时可能还拿不到）。
  const selfUpdate = createSelfUpdater({ managerOf: () => managerOf(ctx), current: PLUGIN_VERSION })
  // config 是 loader 传给本插件的**那一个子对象**（cordis：`runtime.callback(ctx, this.config)`），
  // 也就是 profile 里 `- id: plugin-market` 下 `config:` 里的内容。所以 `allowRestart`
  // 必须写在 `config:` 里面——写在它旁边的顶层会被**静默忽略**（参考实现 #227 踩过这一条）。
  // 另外，本插件没有声明 Config schema，cordis 的 `resolveConfig` 在没有 Config 时
  // 原样返回（`if (!runtime.Config) return config`），所以 `config` 可能就是 undefined
  // 或任意值——下面一律用可选访问，不假设它是对象。
  const routes = buildRoutes(ctx, catalog, selfUpdate, config)
  // N7：订阅官方 updateBundle 的进度事件，把 requestId 映射到作业的 phase。
  // 该监听器随市场 fiber 销毁（ctx.on 自带生命周期），不额外保存句柄。
  if (typeof ctx.on === 'function' && routes.__handlers && typeof routes.__handlers.noteUpdateState === 'function') {
    ctx.on('plugin-manager/update-state', (progress) => { routes.__handlers.noteUpdateState(progress) })
    if (typeof routes.__handlers.noteInstallState === 'function') ctx.on('plugin-manager/install-state', (p) => { routes.__handlers.noteInstallState(p) })
    if (typeof routes.__handlers.noteInstallLog === 'function') ctx.on('plugin-manager/install-log', (c) => { routes.__handlers.noteInstallLog(c) })
    // /catalog 和 /installed 每次读取当前 bundle 状态，插件操作无需清空上游目录与分片。
  }

  // 擦掉上一次进程留下的热挂载输入。**必须在这里做**：那棵子树是运行期专用的，
  // 而它的输入文件是会在启动时被 loader 组装的——留一个下来，下一次启动就会把
  // 一个「装过但早已卸载」的行重新挂上去，或者更糟：与 bundle 层插同一个 id
  // （这是**硬启动失败**，DSH 的启动是全有全无的）。
  // 目录拿不到就跳过：没有 profile 目录 = 本次进程根本不会写热挂载文件。
  try {
    const profileDir = profileDirOf(ctx)
    if (profileDir !== null) {
      const removed = cleanHotDir(profileDir)
      if (removed > 0) console.log(`[${PLUGIN_NAME}] 清掉上次进程留下的 ${removed} 个热挂载输入`)
    }
  } catch (error) {
    // 清理失败绝不能拦住市场启动：它只是删几个我们自己的临时文件。
    console.warn(`[${PLUGIN_NAME}] 清理热挂载输入失败（不影响浏览与安装）：${describe(error)}`)
  }

  const disposeRoute = webServer.register({
    kind: 'prefix',
    path: ROUTE_PREFIX,
    // 默认要求认证（官方 WebRoute.auth 默认 'required'），并在统一前缀入口强制 owner 校验：
    // 市场全部路由（包括只读目录、状态与设置）都只对 owner 开放，避免后续新增子路由漏挂鉴权。
    auth: 'required',
    handler: async (req, res, peer) => {
      try {
        if (!requireOwnerPeer(req, res, peer)) return
        await routes.dispatch(req, res)
      } catch (error) {
        // 这里只负责让客户端拿到一个能读的 500；细节进日志与 hint，不假装成功。
        console.error(`[${PLUGIN_NAME}] 请求处理失败：`, error)
        if (res.headersSent === true) {
          if (res.writableEnded !== true) res.end()
          return
        }
        sendError(res, 500, 'internal', {
          hint: `这次请求在插件里抛错了：${describe(error)}；重试一次，仍失败就看宿主日志。`
        })
      }
    }
  })

  // 卸载时必须撤掉路由：同一条 prefix 在下一次 apply 时重复注册会直接 throw。
  // N8：同时卸载市场代挂的所有热挂载子树，避免市场停用后留下孤儿子树。
  const disposeHotMounts = () => { void disposeAllHotMounts() }
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => { disposeRoute(); disposeHotMounts() }, `${PLUGIN_NAME}: prefix route`)
  } else if (typeof ctx.on === 'function') {
    ctx.on('dispose', () => { disposeRoute(); disposeHotMounts() })
  }
}
