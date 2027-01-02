/**
 * 目录数据层：抓取 → 校验 → 内存缓存 → 纯函数查询。
 *
 * 这里刻意把「网络」和「计算」分开：createCatalogCache 承载唯一的副作用，
 * 其余导出都是纯函数。verifier 可以拿本地 fixture 直接断言，不用起宿主、不用联网。
 * fetch 可注入（默认全局 fetch），注入后整个抓取策略也能离线测。
 *
 * 源顺序的理由见 resolveSources：目录官方地址挂在 GitHub Pages 上，宿主进程走直连
 *（DSH 只认 HTTP(S)_PROXY，不读系统代理）常常 25s 超时，而 npm 镜像 100ms 级就能返回同一份数据。
 */

import {
  CATALOG_PACKAGE,
  DEFAULT_NPM_REGISTRIES,
  MAX_CATALOG_PAYLOAD_BYTES,
  NPM_METADATA_TIMEOUT_MS,
  NPM_TARBALL_TIMEOUT_MS,
  readCatalogFromNpm,
  registryHost,
  timeoutSignal
} from './catalog-npm.js'
import { readBoundedBody } from './http-body.js'
import { etagOf, looksLikeShardManifestUrl, readCatalogFromShards, SHARD_PROTOCOL } from './catalog-shard-fetch.js'

/** 官方快照地址：npm 路线全部失败时的最后兜底。 */
export const DEFAULT_SOURCE = 'https://awesome-dsh-plugin.com/plugins.json'
/**
 * 分片清单地址（format 2，2026-11-11 起）。
 *
 * 与 `DEFAULT_SOURCE` **同站同目录**：发布端把 `catalog/catalog.json` + `catalog/shards/*`
 * 发布到同一个静态站，所以以后者推导前者。分片清单 404（上游还没跑发布脚本）时
 * 这个源按 `no-manifest` 失败，源列表继续走到 npm / 单片 URL——行为与以前完全一致。
 */
export const DEFAULT_SHARD_MANIFEST = new URL(`${SHARD_PROTOCOL.SHARD_MANIFEST_NAME}`, new URL('./', DEFAULT_SOURCE)).toString()
export const SOURCE_ENV = 'DSHM_REGISTRY_URL'
export const NPM_MIRROR_ENV = 'DSHM_NPM_MIRROR'

/**
 * 目录 JSON 的响应体上限（审查任务 1）。
 *
 * **与 npm 源共用同一个数**（`MAX_CATALOG_PAYLOAD_BYTES`）：两条路读的是同一份
 * plugins.json，两套上限正是 2026-11-10 那次事故的结构性根因（npm 那条量的是整包解压
 * 总量、把用户不读的 `index.json` 也算进去，于是同一份载荷在一条路上撞墙、另一条没事）。
 * 这个数由 npm 侧按「载荷自身增长」定，这里只是引用，不另立一套。
 *
 * 真实体积（`dsh-plugin-catalog` 包内量）：2026-10-18 是 6.87 MiB，2026-11-09 是
 * 12.30 MiB（9,714 条），约 0.25 MiB/天。
 */
export const MAX_CATALOG_JSON_BYTES = MAX_CATALOG_PAYLOAD_BYTES

/** 契约 §3.4：内存缓存 TTL 10 分钟。 */
export const CACHE_TTL_MS = 10 * 60 * 1000

/**
 * 超时预算：npm 元数据短、tarball 要下 1MB+；官方地址已知慢，给它 30s。
 * 用户自己指定的 URL 按原来的 15s 契约走——那是他对自己的网络下的判断。
 */
export const CUSTOM_URL_TIMEOUT_MS = 15_000
export const OFFICIAL_URL_TIMEOUT_MS = 30_000

/**
 * 抓取失败后的冷却窗口：所有源都挂掉时，界面上的每次点击都不该重新走一遍完整源列表。
 * 这只影响自动抓取的速度，不会把失败说成成功——错误码原样返回。
 * 显式刷新（/refresh）绕过它，仍然会真的去请求一次。
 */
export const FAILURE_COOLDOWN_MS = 30_000

function text(value) {
  return value === null || value === undefined ? '' : String(value)
}

function optionalText(value) {
  if (value === null || value === undefined) return null
  const result = String(value).trim()
  return result === '' ? null : result
}

function numberOrNull(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function stripTrailingSlashes(value) {
  return String(value).replace(/\/+$/, '')
}

function hostOf(url) {
  try {
    return new URL(String(url)).host
  } catch {
    return String(url)
  }
}

/**
 * 按顺序给出要尝试的目录源（每个源只试一次，源列表本身就是重试）。
 *
 * - `DSHM_REGISTRY_URL` 非空 → 只用它：用户指名了自己的目录，就不该在他那边不通时
 *   悄悄换回我们的源（那样会让基于 fixture 的测试打到真实网络）。写错了也照样报错，
 *   错误里带上他填的值。**如果它看起来是分片清单**（`…/catalog.json`），走分片路径。
 * - `DSHM_NPM_MIRROR` 非空 → 只用它；否则国内镜像优先、npm 官方兜底。
 * - 最后永远留一个官方 URL 源，保证镜像全挂时市场还有救。
 *
 * **分片源排在最前**（2026-11-11）：分片是同一份目录的更小传输形态，单片 2 MiB × 24
 * 对 12.9 MiB 单体——弱网下前者能成、后者超时。官方 URL 那一条同时保留**单片**
 * `plugins.json` 的兜底，所以分片清单 404（上游还没跑发布脚本）时行为与以前完全一致。
 */
export function resolveSources(env = process.env) {
  const custom = optionalText(env?.[SOURCE_ENV])
  if (custom !== null) {
    const isShard = looksLikeShardManifestUrl(custom)
    return [{
      kind: isShard ? 'shards' : 'url',
      url: custom,
      manifestUrl: isShard ? custom : undefined,
      timeoutMs: CUSTOM_URL_TIMEOUT_MS,
      label: custom,
      short: hostOf(custom)
    }]
  }

  const mirror = optionalText(env?.[NPM_MIRROR_ENV])
  const registries = (mirror !== null ? [mirror] : DEFAULT_NPM_REGISTRIES).map(stripTrailingSlashes)
  const sources = []
  // 分片源（官方站）：优先试，因为它是「小分片 + 可增量」的那条路。
  sources.push({
    kind: 'shards',
    manifestUrl: DEFAULT_SHARD_MANIFEST,
    timeoutMs: OFFICIAL_URL_TIMEOUT_MS,
    label: DEFAULT_SHARD_MANIFEST,
    short: `${hostOf(DEFAULT_SHARD_MANIFEST)} (分片)`
  })
  sources.push(...registries.map((registry) => ({
    kind: 'npm',
    registry,
    pkg: CATALOG_PACKAGE,
    metadataTimeoutMs: NPM_METADATA_TIMEOUT_MS,
    tarballTimeoutMs: NPM_TARBALL_TIMEOUT_MS,
    label: `npm:${CATALOG_PACKAGE} (${registryHost(registry)})`,
    short: `npm ${registryHost(registry)}`
  })))
  sources.push({
    kind: 'url',
    url: DEFAULT_SOURCE,
    timeoutMs: OFFICIAL_URL_TIMEOUT_MS,
    label: DEFAULT_SOURCE,
    short: hostOf(DEFAULT_SOURCE)
  })
  return sources
}

/** 契约 §3.3：正文以 `<` 开头（HTML/DOCTYPE）就不是 JSON 契约里的数据。 */
export function looksLikeHtml(body) {
  if (typeof body !== 'string') return false
  const head = body.trimStart().slice(0, 64).toLowerCase()
  if (head === '') return false
  return head.startsWith('<')
}

/**
 * 契约 §3.3：JSON 对象 + plugins 数组 + count 数字，缺一不可。
 *
 * 还要**交叉核对** `plugins.length` 与 `count`：只查类型的话，一个结构合法但内容空/截断的
 * 正文（`{count:4412, plugins:[]}`）会被当成新鲜目录覆盖掉好缓存——市场整个变空、
 * 分类 chips 消失，而且因为 `stale:false` 连「缓存可能过期」的横幅都不显示，
 * 看起来就像「真的一共有 0 个插件」。抓取失败宁可报错，也不能静默清空。
 * 容差：小目录给足余量（用户自己写一个 `DSHM_REGISTRY_URL` 时，`count` 常常只是随手写的），
 * 大目录按 2% 判——真正要挡的是「差一个数量级」的截断/坏数据，而不是手工目录里 count 没跟上。
 */
export function validateCatalogPayload(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: '返回的不是 JSON 对象。' }
  }
  if (!Array.isArray(raw.plugins)) {
    return { ok: false, message: '缺少 plugins 数组。' }
  }
  if (!Number.isFinite(raw.count)) {
    return { ok: false, message: '缺少数字类型的 count。' }
  }
  const declared = raw.count
  const actual = raw.plugins.length
  // count 是**条数**，必须是非负整数。负数/小数不是「目录很小」，是坏数据（或者坏掉的
  // CDN 缓存/镜像）。这条必须**先**判：下面的核对式是 `declared > 0 && actual === 0`，
  // 只挡得住正数——`{count:-1, plugins:[]}` 会让 `declared > 0` 不成立而直接放行，
  // 再以 `stale:false`、`error:null` 覆盖掉好缓存：市场变空、分类消失、**连过期横幅都不显示**，
  // 看起来就像「真的一共 0 个插件」。小数同理（tolerance 有 5 条余量，
  // `{count:1.5, plugins:[{}]}` 的差值 0.5 < 5 也会被放行）。
  // 合法的空目录（count:0, plugins:[]）不受影响。
  if (!Number.isInteger(declared) || declared < 0) {
    return { ok: false, message: `count 必须是 ≥0 的整数，收到 ${declared}。` }
  }
  // count 声明有内容却给不出条目：这不是「目录很小」，是坏数据（截断/清空）。
  if (declared > 0 && actual === 0) {
    return { ok: false, message: `count 声明 ${declared} 个插件，但 plugins 是空的。` }
  }
  // 小目录（≤100）至少给 5 条余量：手工维护的源里 count 写错几条很常见，
  // 而那些目录本身就只有几十条——按 1% 算容差 1 会把它们整源拒掉。
  const tolerance = declared <= 100 ? 5 : Math.max(5, Math.ceil(declared * 0.02))
  if (Math.abs(actual - declared) > tolerance) {
    return { ok: false, message: `count（${declared}）与 plugins 条数（${actual}）相差过大，疑似截断或坏数据。` }
  }
  return { ok: true }
}

/** 分类标签表：源里是 { id: { zh, en } }，也容忍纯字符串。
 *
 *  用 `Object.create(null)` 而不是 `{}`：键来自上游 JSON，`__proto__` 这个键在普通对象上
 *  会走**原型 setter**——声明的那条标签被当原型赋值吃掉（不成为 own key），
 *  同时把对象的原型换成上游给的值；`categoryCounts` 随后 `labels[id] ?? {}` 读它时
 *  就可能渲染出注入的文案（独立审计实测）。换成无原型对象后 `__proto__` 只是一个
 *  普通 own key，行为与其它分类 id 完全一致。（已确认没有污染到 Object.prototype。） */
export function normalizeLabels(raw) {
  const labels = Object.create(null)
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return labels
  for (const [id, value] of Object.entries(raw)) {
    if (id === '') continue
    if (typeof value === 'string') {
      labels[id] = { zh: value, en: value }
      continue
    }
    if (value !== null && typeof value === 'object') {
      labels[id] = { zh: text(value.zh), en: text(value.en) }
    }
  }
  return labels
}

/**
 * 截图允许的 host（上游 build-site.mjs 的白名单，照抄）。
 *
 * 上游为什么限定这几个（原文）：「a third-party image host would let a list PR plant
 * a tracking pixel in every storefront user's browser」。
 *
 * 市场**仍然自己再校验一遍**：上游今天合规不代表缓存里的旧数据合规，而这条约束的
 * 价值恰恰是防「数据被投毒」——只信数据源自己，等于把唯一防线交给可能被改的那一端。
 */
const SCREENSHOT_HOSTS = new Set([
  'raw.githubusercontent.com',
  'user-images.githubusercontent.com',
  'camo.githubusercontent.com',
  'github.com'
])

/** 截图 URL 只接受 https + 白名单 host；其余丢弃（不是整条作废）。 */
function safeScreenshots(value) {
  if (!Array.isArray(value)) return null
  const kept = []
  for (const entry of value) {
    if (typeof entry !== 'string' || entry === '') continue
    let parsed
    try {
      parsed = new URL(entry)
    } catch {
      continue
    }
    if (parsed.protocol !== 'https:') continue
    if (!SCREENSHOT_HOSTS.has(parsed.hostname)) continue
    kept.push(entry)
  }
  return kept.length > 0 ? kept : null
}

/**
 * 预构建产物地址（上游 tarball 字段）：作者声明的 release tarball。
 *
 * 上游说明：有些插件只发布构建产物、从源码装不了，`github:owner/repo` 会给用户
 * 一条坏命令。所以这个字段要能进安装命令——**它是会被塞进命令行的字符串**，
 * 因此形状必须收紧：只接受 https 且以 .tgz / .tar.gz 结尾。
 */
function safeTarball(value) {
  const raw = optionalText(value)
  if (raw === null) return null
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (!/\.(tgz|tar\.gz)$/i.test(parsed.pathname)) return null
  return raw
}

/** 单条目录项 → 契约 §2.2 的 item 形状；不做过滤，源里有多少条就产出多少条。 */
export function normalizeItem(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const name = optionalText(source.name) ?? ''
  const owner = optionalText(source.owner) ?? ''
  const npm = optionalText(source.npm)
  const url = optionalText(source.url)
  // 契约 §2.2：spec 优先级 npm → 仓库地址 → null；纯预构建 tarball（非 npm）不直接安装。
  const urlIsTarball = url !== null && /^https:\/\//i.test(url) && /\.(tgz|tar\.gz)$/i.test(new URL(url).pathname)
  const tarball = safeTarball(source.tarball) ?? (urlIsTarball ? url : null)
  const spec = npm ?? (urlIsTarball ? null : url)

  const rawDescription = source.description
  const description =
    typeof rawDescription === 'string'
      ? { zh: rawDescription, en: rawDescription }
      : {
          zh: text(rawDescription?.zh),
          en: text(rawDescription?.en)
        }

  // ── 能力披露三件套（上游 2026-10 起）────────────────────────────────────
  //
  // **「缺失」≠「干净」**：上游 build-site.mjs 的原话是
  //   「An entry absent here was NOT scanned — the surfaces print that as 未检出,
  //     never as clean.」
  // 实测（2026-10-18，5786 条）capabilities 与 capabilityRedLines 是**一起出现/一起
  // 缺失**的（都 5275 条），缺失的 511 条是**没扫过**。
  //
  // 所以这里必须让三种状态可区分：
  //   null       = 未扫描（不知道，不能说安全）
  //   []         = 扫过、没发现
  //   [...]      = 扫过、有内容
  // 把未扫描渲染成空数组/空白，等于给一个没检查过的插件背书。
  const capabilities = Array.isArray(source.capabilities)
    ? source.capabilities.filter((entry) => typeof entry === 'string' && entry !== '')
    : null
  const capabilityRedLines = Array.isArray(source.capabilityRedLines)
    ? source.capabilityRedLines.filter((entry) => typeof entry === 'string' && entry !== '')
    : null
  // 「扫过」的判据是**至少一侧给出了数组**。类型不对（字符串、数字…）不算扫过：
  // 把坏数据当成「扫过、没问题」比当成「未扫描」更危险——那是在替它背书。
  const scanned = capabilities !== null || capabilityRedLines !== null

  const item = {
    id: owner === '' ? name : `${owner}/${name}`,
    name,
    owner,
    npm,
    spec,
    installable: spec !== null,
    version: optionalText(source.version),
    category: optionalText(source.category) ?? 'other',
    description,
    url,
    page: optionalText(source.page),
    stars: numberOrNull(source.stars) ?? 0,
    // **downloads 的 null ≠ 0**：上游说 null 是「这个条目根本没有 npm 包」
    // （实测 2839 条，其中无 npm 2819 条），是覆盖缺口而不是「发布了没人用」。
    // 调用方必须把两者分开显示（见 client.js 的 meta.downloadsNoData）。
    downloads: numberOrNull(source.downloads),
    downloadsStart: optionalText(source.downloadsStart),
    downloadsEnd: optionalText(source.downloadsEnd),
    downloadsCheckedAt: optionalText(source.downloadsCheckedAt),
    added: optionalText(source.added),
    capabilities: scanned ? capabilities ?? [] : null,
    capabilityRedLines: scanned ? capabilityRedLines ?? [] : null,
    capabilityCheckedAt: optionalText(source.capabilityCheckedAt),
    screenshots: safeScreenshots(source.screenshots),
    tarball,
    install: optionalText(source.install),
    // 以下四项是 join 结果的位置；先给默认值，保证 item 形状恒定。
    installed: false,
    installedVersion: null,
    enabled: null,
    updateAvailable: false,
    dshRange: optionalText(source.engines?.dsh),
    changelog: optionalText(source.changelog)?.slice(0, 2000) ?? null
  }
  const target = catalogTargetOf(item)
  item.sourceKind = target?.kind ?? 'unknown'
  const repo = target?.repo
  if (repo?.host === 'github.com') {
    item.releasesUrl = 'https://github.com/' + encodeURIComponent(repo.owner) + '/' + encodeURIComponent(repo.repo) + '/releases'
  }
  return item
}

/**
 * 分类计数（契约 §2.2）：只保留目录里真实存在且 count>0 的分类，按 count 降序。
 * 用全量目录算，不受当前筛选影响，否则 chips 会随搜索跳动。
 */
export function categoryCounts(plugins, labels = {}) {
  const counts = new Map()
  for (const item of Array.isArray(plugins) ? plugins : []) {
    const id = typeof item?.category === 'string' && item.category !== '' ? item.category : 'other'
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 0)
    .map(([id, count]) => {
      const label = labels[id] ?? {}
      return {
        id,
        zh: typeof label.zh === 'string' && label.zh !== '' ? label.zh : id,
        en: typeof label.en === 'string' && label.en !== '' ? label.en : id,
        count
      }
    })
    .sort((a, b) => b.count - a.count || compareText(a.id, b.id))
}

/**
 * 原始目录 → 缓存快照（不含 fetchedAt/stale，那两项由缓存层填）。
 * source 用抓取时实际请求的地址，而不是源文件里自称的仓库地址。
 */
export function normalizeCatalog(raw, options = {}) {
  const plugins = (Array.isArray(raw?.plugins) ? raw.plugins : []).map(normalizeItem)
  // 相同目录 ID 不能靠数组顺序选择目标。保留详情供核对，禁止写操作。
  const ids = new Map()
  for (const item of plugins) ids.set(item.id, (ids.get(item.id) ?? 0) + 1)
  plugins.forEach((item, i) => {
    if (ids.get(item.id) > 1) {
      item.ambiguous = true
      item.installable = false
      item.viewKey = JSON.stringify([item.id, item.spec, i])
    }
  })
  const categoryLabels = normalizeLabels(raw?.categories)
  const source =
    optionalText(options.source) ?? optionalText(raw?.url) ?? optionalText(raw?.source) ?? DEFAULT_SOURCE
  return {
    source,
    updated: optionalText(raw?.updated),
    // count 用实际规范化出来的条数：契约示例里两者相等，以实际数据为准更不容易骗客户端。
    count: plugins.length,
    categoryLabels,
    categories: categoryCounts(plugins, categoryLabels),
    plugins
  }
}

function compareText(a, b) {
  return compareLower(text(a).toLowerCase(), text(b).toLowerCase())
}

function compareLower(left, right) {
  if (left === right) return 0
  return left < right ? -1 : 1
}

/**
 * 搜索归一化的**记忆化**包装。
 *
 * 为什么需要：客户端搜索框有 300ms 防抖，所以**不是**每个按键都发请求；但每敲完
 * 一个词（防抖落定）就要发一次 /catalog，翻页、改排序、切分类、刷新目录各发一次，
 * 每次请求都要把整份目录的参与匹配字段重新折叠一遍。用真实快照（4412 条）量过，
 * 一次请求折叠 30884 个字符串 = **约 33ms 同步 CPU**，其中 normalization + 去组合符
 * 占 24ms（`\p{M}+` 正则扫 1.5M 字符最贵）。这段时间花在**宿主的事件循环**上，
 * 它同时还在跑流式输出。同一个词搜第二次、翻页、改排序时字段都没变，折叠结果可以
 * 复用：光这一处记忆化就把整个请求从约 53ms 降到约 18ms（再叠上下面 matchIndexFor
 * 的索引记忆化，共约 8ms）。
 *
 * 缓存键是**字符串本身**（不是条目对象、也不是 id）：joinInstalled 每次请求都用
 * `{...item}` 造新对象，挂在对象上的 WeakMap 永远命中不了；而且目录刷新后条目对象
 * 会整批换掉。按内容缓存与这两种情况都无关，且同样的字符串天然共享结果
 * （`dsh-drag-and-drop` 这类重名在目录里大量重复）。
 *
 * 上界：到了 FOLD_CACHE_CAP 就整个清空。不清空会让一个长时间运行、目录频繁刷新的
 * 宿主缓慢涨内存；全清只损失一次冷启动（约 30ms），换取上界确定且实现足够短。
 * 真实目录的参与匹配字段合计约 1.5M 字符、25606 个去重字符串，所以 65536 是 2.6 倍余量，
 * 实际几乎碰不到清空路径。**真到达上界时堆增长实测约 18MB**（不是「几 MB」——这是我
 * 最初写注释时的乐观估计，被独立审计量出来纠正了）；相对整份目录快照仍算小。
 */
/**
 * OPT-1（P0 性能）：旧的全局 foldCache 上限 65,536，真实 18,281 条目录的搜索字段
 * 去重后有 ~104,736 个字符串，每搜一轮都会触顶 clear()，暖缓存永远不暖（实测
 * 第 2–6 轮搜索仍要 135–155 ms CPU）。改为按 item 一次性预折叠：WeakMap 随 item
 * 回收、不污染 JSON、不占用任何全局上限；查询词只分词一次，扫描过程零临时数组。
 */
function foldText(value) {
  if (typeof value !== 'string' || value === '') return ''
  // NFKD 把 `é` 拆成 `e` + 组合符，再把组合符去掉：`José` 要能被 `jose` 搜到。
  return value.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
}

const FIELD_SEPARATOR = '\u0000'
const URL_QUERY_HINT = /[/.]/
// 命中前必须核对的全部参与搜索的原始字段（含 capabilities）：WeakMap 只保证键不泄漏，
// 不保证 item 没被原地改过（例如 capabilities.push(...) 或改 description），不做逐字段核对就会返回旧折叠结果。
function sameSearchInput(item, entry) {
  const description = item.description
  const descZh = description && typeof description === 'object' ? (description.zh || '') : (description || '')
  const descEn = description && typeof description === 'object' ? (description.en || '') : ''
  return entry.raw0 === (typeof item.id === 'string' ? item.id : '') &&
    entry.raw1 === (typeof item.name === 'string' ? item.name : '') &&
    entry.raw2 === (typeof item.owner === 'string' ? item.owner : '') &&
    entry.raw3 === (typeof item.npm === 'string' ? item.npm : '') &&
    entry.raw4 === descZh &&
    entry.raw5 === descEn &&
    entry.raw6 === (typeof item.url === 'string' ? item.url : '') &&
    entry.rawCaps === (Array.isArray(item.capabilities) ? item.capabilities.join(' ') : '')
}

// 第 2 层：按 item 引用的 WeakMap（无全局条数硬顶、从不整体 clear）：item 不可达后条目由 GC 自动回收，
// 不会跨快照长期驻留；每次命中都做 sameSearchInput 全字段核对，原地改 capabilities 等字段立即失效重算。
const searchFieldsCache = new WeakMap()

// 第 1 层：快照级 fields 槽位缓存。只保留当前活动快照数组引用对应的一份槽位表；新快照数组切换时
// 直接替换整个引用，旧槽位表及其 entry 立即解除强引用交给 GC，不做 16,384 硬顶 clear。
// 槽位按**原数组下标**对齐（切分类/installed 过滤不丢槽位），值只存 entry（不额外持强 item 引用），
// 命中前同样过 sameSearchInput，因此 list 原地换元素或改字段都安全。
let activeSearchSnapshot = null // { list, length, slots: Array<entry | undefined> }

// 第 3 层：跨对象拷贝的折叠复用（joinInstalled 每次请求用 {...item} 造全新对象，WeakMap 永远 miss）。
// 旧实现用 url → entry 的单个 Map，16384 满时 clear()，导致 18,281 条目录每次全新拷贝都全量重折叠。
// 改为**双代轮换（generational）**：当前代容量 32768（> 18,281 与 20,000 目录规模，正常工作集装得下、
// 根本不轮换）；即使超过当前代容量，旧条目进入上一代继续服役一轮，查找先查当前代再查上一代，
// 彻底避免「整代同时失效 → 下次请求全量冷启动」的抖动。value 只存折叠结果与原始字符串（不存 item 对象），
// 内存上界固定（最多 2 代），命中前同样逐字段核对全部搜索输入（含 capabilities）。
const SEARCH_COPY_CACHE_CAP = 32768
let copyFoldCurrent = new Map()
let copyFoldPrevious = new Map()

// 公开只读诊断计数（测试用它断言「没有全量重建」，不依赖机器耗时的脆弱阈值）。
const searchCacheDiagnostics = { builds: 0, itemHits: 0, slotHits: 0, copyHits: 0, snapshotSwitches: 0, generationRotations: 0 }
export function getSearchCacheDiagnostics() {
  return {
    ...searchCacheDiagnostics,
    activeSnapshotItems: activeSearchSnapshot === null ? 0 : activeSearchSnapshot.length
  }
}

function buildSearchEntry(item) {
  const idRaw = typeof item.id === 'string' ? item.id : ''
  const nameRaw = typeof item.name === 'string' ? item.name : ''
  const ownerRaw = typeof item.owner === 'string' ? item.owner : ''
  const npmRaw = typeof item.npm === 'string' ? item.npm : ''
  const urlRaw = typeof item.url === 'string' ? item.url : ''
  const descZh = item.description && typeof item.description === 'object' ? (item.description.zh || '') : (item.description || '')
  const descEn = item.description && typeof item.description === 'object' ? (item.description.en || '') : ''
  const capsRaw = Array.isArray(item.capabilities) ? item.capabilities.join(' ') : ''
  const fields = [idRaw, nameRaw, ownerRaw, npmRaw, descZh, descEn, capsRaw]
    .map(foldText)
    .filter((value) => value !== '')
  searchCacheDiagnostics.builds += 1
  return {
    fields,
    hay: fields.join(FIELD_SEPARATOR),
    url: foldText(urlRaw),
    raw0: idRaw,
    raw1: nameRaw,
    raw2: ownerRaw,
    raw3: npmRaw,
    raw4: descZh,
    raw5: descEn,
    raw6: urlRaw,
    rawCaps: capsRaw
  }
}

function searchFieldsAtSlot(slots, index, item) {
  const slot = slots[index]
  if (slot !== undefined && sameSearchInput(item, slot)) {
    searchCacheDiagnostics.slotHits += 1
    return slot
  }
  const cached = searchFieldsCache.get(item)
  if (cached !== undefined && sameSearchInput(item, cached)) {
    searchCacheDiagnostics.itemHits += 1
    slots[index] = cached
    return cached
  }
  const urlKey = typeof item.url === 'string' ? item.url : ''
  if (urlKey !== '') {
    const fromCurrent = copyFoldCurrent.get(urlKey)
    const fromPrevious = fromCurrent === undefined ? copyFoldPrevious.get(urlKey) : undefined
    const hit = fromCurrent !== undefined && sameSearchInput(item, fromCurrent)
      ? fromCurrent
      : (fromPrevious !== undefined && sameSearchInput(item, fromPrevious) ? fromPrevious : undefined)
    if (hit !== undefined) {
      searchCacheDiagnostics.copyHits += 1
      searchFieldsCache.set(item, hit)
      if (fromCurrent === undefined) {
        if (copyFoldCurrent.size >= SEARCH_COPY_CACHE_CAP) rotateCopyFoldGeneration()
        copyFoldCurrent.set(urlKey, hit)
      }
      slots[index] = hit
      return hit
    }
  }
  const entry = buildSearchEntry(item)
  searchFieldsCache.set(item, entry)
  if (urlKey !== '') {
    if (copyFoldCurrent.size >= SEARCH_COPY_CACHE_CAP) rotateCopyFoldGeneration()
    copyFoldCurrent.set(urlKey, entry)
  }
  slots[index] = entry
  return entry
}

function rotateCopyFoldGeneration() {
  // 仅丢弃上一代（更早的字符串折叠结果），上一代里的内容仍有机会被当前请求重新命中/提升。
  copyFoldPrevious = copyFoldCurrent
  copyFoldCurrent = new Map()
  searchCacheDiagnostics.generationRotations += 1
}

/**
 * P2-1 搜索同义词表。
 *
 * 两类规则：
 *   - terms（双向等价）：组内任意一个词都可以作为查询词，互相扩成「可接受词集合」。
 *     只收 34 组高置信度日常搜索词；刻意排除 model / key / 推送 / git 这类高频泛词或
 *     多义词（它们扩同义词会把大量无关条目拉进来）。
 *   - broad（单向泛化）：只把宽泛词往具体工具/技术名扩（如 数据库 → sqlite），
 *     反向不扩（搜 sqlite 不会多出所有只写「数据库」的条目）。
 *
 * 匹配边界：英文同义词按整词匹配（允许词尾复数 s），防 git 命中 digital、ui 命中 build；
 * 中文同义词按子串匹配。字面查询词本身仍走原有 includes 规则（不改变既有搜索契约）。
 */
export const SEARCH_TERM_GROUPS = Object.freeze([
  ['crash', '闪退', '崩溃'],
  ['login', '登录', '登陆'],
  ['memory', '记忆'],
  ['screenshot', '截图'],
  ['network', '网络'],
  ['proxy', '代理'],
  ['ui', '界面'],
  ['theme', '主题', '皮肤'],
  ['install', '安装'],
  ['uninstall', '卸载'],
  ['update', '更新', '升级'],
  ['backup', '备份'],
  ['restore', '恢复', '还原'],
  ['export', '导出'],
  ['import', '导入'],
  ['download', '下载'],
  ['upload', '上传'],
  ['sync', '同步'],
  ['search', '搜索', '检索'],
  ['chat', '对话', '聊天'],
  ['session', '会话'],
  ['prompt', '提示词'],
  ['skill', '技能'],
  ['tool', '工具'],
  ['plugin', '插件'],
  ['terminal', '终端'],
  ['cli', '命令行'],
  ['file', '文件'],
  ['folder', '文件夹'],
  ['database', '数据库'],
  ['cache', '缓存'],
  ['notification', '通知'],
  ['image', '图片', '图像'],
  ['voice', '语音']
].map((group) => Object.freeze(group.slice())))

export const SEARCH_BROAD_SYNONYMS = Object.freeze({
  数据库: Object.freeze(['sqlite']),
  database: Object.freeze(['sqlite']),
  浏览器自动化: Object.freeze(['playwright']),
  笔记: Object.freeze(['obsidian']),
  图表: Object.freeze(['mermaid'])
})

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const asciiWordCache = new Map()
function asciiWordMatcher(term) {
  let re = asciiWordCache.get(term)
  if (re === undefined) {
    // 英文按整词匹配（前后不能是字母/数字），允许词尾复数 s。
    re = new RegExp(`(?<![a-z0-9])${escapeRegExp(term)}s?(?![a-z0-9])`)
    asciiWordCache.set(term, re)
  }
  return (field) => re.test(field)
}

function synonymMatcher(term) {
  // 含 CJK 等非 ASCII 字符的词按子串匹配；纯 ASCII 词按整词匹配（允许复数 s）。
  if (/[^\x00-\x7f]/.test(term)) {
    return (field) => field.includes(term)
  }
  return asciiWordMatcher(term)
}

/** 一个查询词 → { literal, synonyms }（synonyms 去重且不含 literal）。 */
function expandQueryToken(token) {
  const seen = new Set([token])
  const synonyms = []
  const add = (word) => {
    const normalized = foldText(word)
    if (normalized !== '' && !seen.has(normalized)) {
      seen.add(normalized)
      synonyms.push({ term: normalized, test: synonymMatcher(normalized) })
    }
  }
  for (const group of SEARCH_TERM_GROUPS) {
    if (group.includes(token)) {
      for (const word of group) add(word)
    }
  }
  const broad = Object.hasOwn(SEARCH_BROAD_SYNONYMS, token) ? SEARCH_BROAD_SYNONYMS[token] : null
  if (broad !== null) {
    for (const word of broad) add(word)
  }
  return { literal: token, synonyms, isUrlQuery: URL_QUERY_HINT.test(token), hasSeparator: token.includes(FIELD_SEPARATOR) }
}

/**
 * 单条 item 的匹配结果：null = 不匹配；true = 全部词都字面命中；false = 至少一个词靠同义词命中。
 * 每个查询词仍必须落在**同一个字段**里命中（字面或某个同义词在该字段内成立），
 * 不允许跨字段拼凑；url 仍只对「地址形状」的字面查询词开放，同义词不参与 url 匹配。
 */
function matchTokensResult(entry, expandedTokens) {
  const { fields, hay, url } = entry
  if (fields.length === 0 && url === '') return null
  let allLiteral = true
  for (let i = 0; i < expandedTokens.length; i += 1) {
    const { literal, synonyms, isUrlQuery, hasSeparator } = expandedTokens[i]
    let literalHit = false
    if (hasSeparator) {
      for (let j = 0; j < fields.length; j += 1) {
        if (fields[j].includes(literal)) { literalHit = true; break }
      }
    } else if (hay.includes(literal)) {
      literalHit = true
    }
    if (!literalHit && url !== '' && isUrlQuery && url.includes(literal)) literalHit = true
    if (literalHit) continue
    allLiteral = false
    let synonymHit = false
    for (let k = 0; k < synonyms.length && !synonymHit; k += 1) {
      const test = synonyms[k].test
      for (let j = 0; j < fields.length; j += 1) {
        if (test(fields[j])) { synonymHit = true; break }
      }
    }
    if (!synonymHit) return null
  }
  return allLiteral
}

/**
 * 搜索：**逐字段**匹配，空白分隔的多个词是「与」（市场类应用的常规语义）。
 *
 * 之前把各字段拼成一个大 haystack 再 `includes`，有个真实缺陷：字段之间用 `\n` 连接，
 * 跨字段的子串也能命中（`beta\nalpha` 匹配「名字叫 beta、作者是 alpha」）。
 * 现在字段各自归一化，词必须落在**同一个字段**里，且所有词都要命中。
 *
 * `url` **保留**在字段里：用户从 GitHub/目录页复制一个仓库地址粘进搜索框是常见操作，
 * 去掉它会让 `https://github.com/owner/repo` 搜出 0 条（回归）。
 * 「搜 `github` 出全量」的噪音主要来自描述里写了 github，不是 url——两者都不能靠删字段解决，
 * 靠的是**分词 + 逐字段**：搜完整地址能精确命中，搜单个通用词仍会有较多结果（这是搜索的本来语义）。
 */
/** 契约 §2.2 的 query/category/installed/updates 过滤。 */
export function filterPlugins(plugins, options = {}) {
  const list = Array.isArray(plugins) ? plugins : []
  // 与 matchesQuery 用同一套归一化（小写 + 去变音符号），否则 `José` 搜 `jose` 会先在这里落空。
  const query = foldText(typeof options.query === 'string' ? options.query.trim() : '')
  const tokens = query === '' ? [] : query.split(/\s+/).filter((token) => token !== '')
  const category =
    typeof options.category === 'string' && options.category !== '' && options.category !== 'all'
      ? options.category
      : null

  const filtered = []
  const filteredIndices = []
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index]
    if (category !== null && item.category !== category) continue
    if (options.source && options.source !== 'all' && item.sourceKind !== options.source) continue
    if (options.installedOnly === true && item.installed !== true) continue
    if (options.updatesOnly === true && item.updateAvailable !== true) continue
    filtered.push(item)
    filteredIndices.push(index)
  }
  if (tokens.length === 0) return filtered
  const expandedTokens = tokens.map(expandQueryToken)
  let snapshot = activeSearchSnapshot
  if (snapshot === null || snapshot.list !== list) {
    searchCacheDiagnostics.snapshotSwitches += 1
    snapshot = { list, length: list.length, slots: new Array(list.length) }
    activeSearchSnapshot = snapshot
  } else if (snapshot.length !== list.length) {
    // 同一数组引用被 push/splice 改长度时同步扩容/收缩槽位，内容仍由逐槽位 item+字段核对保证新鲜。
    snapshot.slots.length = list.length
    snapshot.length = list.length
  }
  const { slots } = snapshot
  // 字面命中优先：全部查询词都字面命中的排在前，靠同义词命中的排在后；
  // 两组各自保持原有输入顺序（稳定分组，不调用 sortPlugins，不改显式排序语义）。
  const exact = []
  const identifiers = []
  const literalHits = []
  const synonymHits = []
  for (let index = 0; index < filtered.length; index += 1) {
    const item = filtered[index]
    const entry = searchFieldsAtSlot(slots, filteredIndices[index], item)
    const matched = matchTokensResult(entry, expandedTokens)
    if (matched === true && options.relevance) {
      const keys = [entry.raw0, entry.raw3, entry.raw1].map(foldText)
      if (keys.includes(query) || entry.url === query) exact.push(item)
      else if (tokens.every(token => keys.some(key => key.includes(token)))) identifiers.push(item)
      else literalHits.push(item)
    } else if (matched === true) literalHits.push(item)
    else if (matched === false) synonymHits.push(item)
  }
  if (options.relevance) return [exact, identifiers, literalHits, synonymHits].flatMap(group => sortPlugins(group, 'top'))
  return literalHits.concat(synonymHits)
}

function numberDesc(a, b) {
  const left = typeof a === 'number' && Number.isFinite(a) ? a : null
  const right = typeof b === 'number' && Number.isFinite(b) ? b : null
  if (left === null && right === null) return 0
  if (left === null) return 1
  if (right === null) return -1
  return right - left
}

/** added 是 ISO 日期串，字典序降序等价于时间降序；缺失排最后。 */
function dateDesc(a, b) {
  const left = typeof a === 'string' && a !== '' ? a : null
  const right = typeof b === 'string' && b !== '' ? b : null
  if (left === null && right === null) return 0
  if (left === null) return 1
  if (right === null) return -1
  if (left === right) return 0
  return left < right ? 1 : -1
}

/** 契约 §2.2 的四种排序；未知值直接抛错，因为调用方应该先校验过（避免悄悄回默认）。 */
export function sortPlugins(plugins, sort = 'top') {
  const list = Array.isArray(plugins) ? plugins.slice() : []
  // 仅 name 排序每次都大量比较 name/owner：预计算一次小写键避免 O(n log n) 次 toLowerCase；
  // top/new/downloads 优先比较数值/日期，大多数元素用不到名称键，直接走原比较器避免包装开销。
  if (sort === 'name') {
    const decorated = list.map((item) => ({ item, name: text(item.name).toLowerCase(), owner: text(item.owner).toLowerCase(), id: text(item.id).toLowerCase() }))
    decorated.sort((a, b) => compareLower(a.name, b.name) || compareLower(a.owner, b.owner) || compareLower(a.id, b.id))
    for (let i = 0; i < decorated.length; i += 1) list[i] = decorated[i].item
    return list
  }
  const byName = (a, b) => compareText(a.name, b.name)
  const comparators = {
    top: (a, b) => numberDesc(a.stars, b.stars) || numberDesc(a.downloads, b.downloads) || byName(a, b),
    new: (a, b) => dateDesc(a.added, b.added) || numberDesc(a.stars, b.stars) || byName(a, b),
    downloads: (a, b) => numberDesc(a.downloads, b.downloads) || numberDesc(a.stars, b.stars) || byName(a, b)
  }
  // `comparators[sort]` 是**原型链**查找：`sort='constructor'` / `'toString'` 会命中原型上的
  // 函数，于是 `=== undefined` 这道守卫被绕过，Array.sort 收到一个返回字符串的假比较器
  // （排序结果无意义）；`'valueOf'` 还会抛一个与「未知排序」无关的 TypeError。
  // 用 `Object.hasOwn` 限定成**自有键**（列出的四种），未知值一律走到下面那句明确报错。
  // HTTP 路径上 index.js 已用 pickQueryEnum 校验过，这里是纵深防御 + 让错误信息可读。
  const comparator = Object.hasOwn(comparators, sort) ? comparators[sort] : undefined
  if (comparator === undefined) {
    throw new Error(`未知排序：${sort}（只能是 top / new / downloads / name）`)
  }
  // 兜底键：`id` 在目录内唯一，用它保证**全序**。
  // 只靠 stars/downloads/name 比较时，同名免 scope 包（真实数据里有 171 组完全并列）会返回 0，
  // 于是并列组的先后由输入顺序决定——刷新一次源顺序变了，同一个插件就可能换页位。
  // 全序让「同样的数据 → 同样的分页」，不会在两页边界上重复或漏掉条目。
  list.sort((a, b) => comparator(a, b) || compareText(a.id, b.id))
  return list
}

/**
 * 契约 §2.2 的 page/pageSize。
 *
 * `page` 超出末页时**收敛到末页**（而不是回一个空页）：市场类应用的常规做法。
 * 之前返回空 items 而 page 仍是原值，界面会显示「共 N 个结果 · 第 5/2 页」+ 空网格——
 * 用户在第 5 页时刷新目录/改筛选让结果变少，就会卡在这个自相矛盾的状态里
 * （客户端只在改搜索条件时重置页码，目录刷新不会）。
 * `pages` 仍按 total 算，`total` 仍是筛选后的真实条数。
 */
export function paginate(items, page = 1, pageSize = 24) {
  const list = Array.isArray(items) ? items : []
  const total = list.length
  const size = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : 24
  const requested = Number.isSafeInteger(page) && page > 0 ? page : 1
  const pages = Math.max(1, Math.ceil(total / size))
  const current = Math.min(requested, pages)
  const start = (current - 1) * size
  return {
    page: current,
    requestedPage: requested,
    pageSize: size,
    total,
    pages,
    items: list.slice(start, start + size)
  }
}

function parseVersion(value) {
  const raw = optionalText(value)
  if (raw === null) return null
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(raw)
  if (match === null) return null
  return {
    parts: [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)],
    pre: match[4] ?? null
  }
}

function comparePrerelease(a, b) {
  const left = a.split('.')
  const right = b.split('.')
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const l = left[index]
    const r = right[index]
    if (l === undefined) return -1
    if (r === undefined) return 1
    const lNumber = /^\d+$/.test(l) ? Number(l) : null
    const rNumber = /^\d+$/.test(r) ? Number(r) : null
    if (lNumber !== null && rNumber !== null) {
      if (lNumber !== rNumber) return lNumber < rNumber ? -1 : 1
      continue
    }
    // 数字标识符小于字母标识符（semver §11）。
    if (lNumber !== null) return -1
    if (rNumber !== null) return 1
    if (l !== r) return l < r ? -1 : 1
  }
  return 0
}

/**
 * 版本比较（semver 子集）：返回 -1/0/1，无法比较时返回 null。
 * 支持可选 v 前缀、缺省 minor/patch、预发布号；忽略 build metadata。
 */
export function compareVersions(a, b) {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (left === null || right === null) return null
  for (let index = 0; index < 3; index += 1) {
    if (left.parts[index] !== right.parts[index]) return left.parts[index] < right.parts[index] ? -1 : 1
  }
  if (left.pre !== null && right.pre === null) return -1
  if (left.pre === null && right.pre !== null) return 1
  if (left.pre !== null && right.pre !== null) return comparePrerelease(left.pre, right.pre)
  return 0
}

/**
 * 是否有更新：只认目录版本严格高于已安装版本（契约 §2.2）。
 * 版本相同、目录更低、任一侧缺失或不可比较 → false。
 * `latest` 仍然展示目录里的当前版本（可能低于已装版本），但那种情况不该渲染成「更新」。
 */
export function isUpdateAvailable(installedVersion, catalogVersion) {
  if (optionalText(installedVersion) === null || optionalText(catalogVersion) === null) return false
  const compared = compareVersions(catalogVersion, installedVersion)
  return compared !== null && compared > 0
}

/**
 * 仓库地址尾段：**仓库名**，不是 URL 的最后一个路径段。
 *
 * 后者不是身份——monorepo 子目录 URL（`…/owner/repo/tree/main/packages/dsh-plugin`）的最后一段
 * 会变成 `dsh-plugin`，甚至 `dsh` / `bundle` / `client` 这类通用词，与别的仓库撞车
 * （实测 4412 条里 471 条含 `/tree/`，435 条的最后一段不等于仓库名）。所以先砍掉
 * `/tree/`、`/blob/` 这类「仓库内位置」标记及其后面的部分，再取最后一段。
 */
export function repoTail(url) {
  const segments = repoSegments(url)
  return segments === null ? null : segments[segments.length - 1]
}

/**
 * 仓库地址的身份段：`[owner, repo]`。
 *
 * **不能取 URL 的最后一段**：monorepo 子目录地址（`…/owner/repo/tree/main/packages/dsh-plugin`）
 * 的最后一段会变成 `dsh-plugin`，甚至 `dsh` / `bundle` / `client` 这类通用词，与别的仓库撞车
 * ——实测 4412 条里 471 条的 URL 带 `/tree/…`，435 条的最后一段不等于仓库名，`dsh` 这一个键
 * 会被两个不同仓库争抢。
 *
 * 所有主流代码托管（GitHub / GitLab / Gitea…）的仓库都固定落在前两段：`/<owner>/<repo>/…`。
 * 所以直接取前两段，比「先找 /tree/ 再回溯」简单且没有边界坑（仓库恰好叫 `tree`、owner 恰好叫
 * `tree`、GitLab 的 `/-/tree/` 形态——启发式在那几种输入上都会算错）。
 */
function repoSegments(url) {
  const value = optionalText(url)
  if (value === null) return null
  let pathname = value
  try {
    pathname = new URL(value).pathname
  } catch {
    // 非绝对 URL（`git@host:owner/repo.git`）：剥掉协议与 user@host 前缀后按分隔符切。
    pathname = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^[^/@]*@[^/:]*:/, '')
  }
  const cleaned = String(pathname).replace(/[?#].*$/, '').replace(/\.git$/i, '')
  const segments = cleaned.split('/').filter((segment) => segment !== '')
  if (segments.length === 0) return null
  return segments.length >= 2 ? [segments[0], segments[1]] : [segments[0]]
}

/** 仓库身份解析：把 Git URL / git shorthand / 宿主 dependencySpec 字符串归一到同一个键。 */
const repoIdentityMemo = new Map()
export function parseRepoIdentity(value) {
  const raw = optionalText(value)
  if (raw === null) return null
  const text = raw.trim()
  if (text === '') return null
  if (repoIdentityMemo.has(text)) return repoIdentityMemo.get(text)
  if (/\.(tgz|tar\.gz)(?:#.*)?$/i.test(text)) return null
  if (/^(file|link|npm|workspace|catalog|jsr):/i.test(text)) return null
  const HOSTS = { github: 'github.com', gitlab: 'gitlab.com', bitbucket: 'bitbucket.org', gist: 'gist.github.com' }
  let withHost = text
  const shorthand = /^(github|gitlab|bitbucket|gist):/i.exec(withHost)
  if (shorthand !== null) withHost = HOSTS[shorthand[1].toLowerCase()] + '/' + withHost.slice(shorthand[0].length).replace(/^\/+/, '')
  // 宿主对非自身包名的 git 依赖会写成 <name>@<spec>：剥掉一层包名@前缀再解析。
  const nameAt = /^(@?[a-z0-9][a-z0-9._~\/-]*)@(?=(?:git\+|https?:|ssh:|git:|github:|gitlab:|bitbucket:|gist:))/i.exec(withHost)
  if (nameAt !== null) withHost = withHost.slice(nameAt[0].length)
  // 去掉出现在 # 之前的 userinfo（http(s) URL 里的凭据段），不是仓库身份的一部分。
  withHost = withHost.replace(/^(git\+)?(https?:\/\/)[^/?#]*@/i, '$1$2')
  let base = withHost
  let commit = null
  let path = null
  const hash = withHost.indexOf('#')
  if (hash !== -1) {
    base = withHost.slice(0, hash)
    for (const part of withHost.slice(hash + 1).split('&').filter(Boolean)) {
      if (/^path:/i.test(part)) {
        const p = part.slice(5).replace(/^\/+|\/+$/g, '')
        if (p !== '') path = p
      } else if (commit === null && /^[0-9a-f]{40}$/i.test(part)) {
        commit = part.toLowerCase()
      }
    }
  }
  let normalized = base
  const scp = /^git@([^/:]+):(.+)$/i.exec(base)
  if (scp !== null) normalized = scp[1] + '/' + scp[2]
  else {
    normalized = normalized.replace(/^git\+/i, '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    normalized = normalized.replace(/^[^@/]+@/, '')
  }
  const slash = normalized.indexOf('/')
  if (slash <= 0) return null
  const host = normalized.slice(0, slash).toLowerCase()
  if (!host.includes('.') && host !== 'localhost') return null
  let rest = normalized.slice(slash + 1)
  // 网页路径里的 /tree/<ref>/<subdir>、/-/tree/<ref>/<subdir>、/blob/<ref>/<file> 只用来补子目录。
  const tree = /(?:^|\/)(?:-\/)?(?:tree|blob)\/([^/]+)\/(.+)$/i.exec(rest)
  if (tree !== null) {
    if (path === null) path = tree[2].replace(/^\/+|\/+$/g, '')
    rest = rest.slice(0, tree.index)
  }
  rest = rest.replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '')
  const segs = rest.split('/').filter(Boolean)
  if (segs.length < 2) return null
  const result = {
    host,
    owner: segs[0],
    repo: segs[1],
    repoKey: (host + '/' + segs[0] + '/' + segs[1]).toLowerCase(),
    path: path === null || path === '' ? null : path,
    commit,
    raw: text
  }
  if (repoIdentityMemo.size >= 4096) repoIdentityMemo.clear()
  repoIdentityMemo.set(text, result)
  return result
}

const itemRepoMemo = new WeakMap()
/** 目录条目能证明的仓库身份：只认 url 字段，不认显示名（按对象缓存，url 不变结果不变）。 */
function itemRepoIdentity(item) {
  if (item === null || typeof item !== 'object') return null
  if (itemRepoMemo.has(item)) return itemRepoMemo.get(item)
  const url = optionalText(item?.url)
  const r = url === null ? null : parseRepoIdentity(url)
  itemRepoMemo.set(item, r)
  return r
}

/** 已装来源能证明的仓库身份：只认宿主回读的 source / gitSpec，绝不拿目录条目去担保。 */
function installedRepoIdentity(bundle) {
  const gitSpec = pinnedGitSpec(bundle?.gitSpec)
  if (gitSpec !== null) return parseRepoIdentity(gitSpec)
  const source = optionalText(bundle?.source)
  if (source === null) return null
  const parsed = parseRepoIdentity(source)
  return parsed === null ? null : parsed
}

/** 仓库身份是否同一：主机 + owner/repo 必须一致；子目录也必须在两侧都给出且相等。 */
export function sameRepoIdentity(a, b) {
  if (a === null || b === null) return false
  if (a.repoKey !== b.repoKey) return false
  const pa = a.path === null ? null : a.path.toLowerCase()
  const pb = b.path === null ? null : b.path.toLowerCase()
  return pa === pb
}

/** registry 来源字符串（宿主 dependencySpec 对 registry 依赖的写法：<name>@<范围>）里的包名。 */
export function registrySourceName(source) {
  const text = optionalText(source)
  if (text === null) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return null // https:、file:、link:、github:、git+https: 等
  if (text.startsWith('@')) {
    const slash = text.indexOf('/')
    if (slash === -1) return null
    const at = text.indexOf('@', slash)
    return (at === -1 ? text : text.slice(0, at)).toLowerCase()
  }
  const at = text.indexOf('@')
  return (at === -1 ? text : text.slice(0, at)).toLowerCase()
}

/** 安装目标身份（可信匹配键）。名称只是建议，不进入可信键： */
export function catalogTargetOf(item) {
  if (item === null || typeof item !== 'object') return null
  const id = optionalText(item.id) ?? optionalText(item.name)
  if (id === null) return null
  const npm = optionalText(item.npm)
  const versionRaw = optionalText(item.version)
  const npmVersion = versionRaw === null ? null : versionRaw.replace(/^v/, '')
  const npmExact = npm !== null && npmVersion !== null && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(npmVersion)
  const repo = itemRepoIdentity(item)
  const spec = optionalText(item.spec)
  const tarball = optionalText(item.tarball)
  let kind = 'unknown'
  if (npm !== null) kind = 'npm'
  else if (repo !== null) kind = 'git'
  else if (tarball !== null || (spec !== null && /\.(tgz|tar\.gz)$/i.test(spec))) kind = 'tarball'
  else if (spec !== null) kind = 'unknown'
  return {
    id,
    name: optionalText(item.name),
    kind,
    npm: npm === null ? null : npm.toLowerCase(),
    npmVersion: npmExact ? npmVersion : null,
    version: versionRaw,
    repo,
    commit: repo?.commit ?? null,
    path: repo?.path ?? null,
    spec,
    tarball,
    source: tarball ?? spec
  }
}

/** 预览与提交共用的唯一目标解析（纯函数，导出供回归真调）： */
export function resolveCatalogTarget(items, request) {
  const list = Array.isArray(items) ? items : []
  const req = request !== null && typeof request === 'object' ? request : {}
  const idKey = optionalText(req.id)
  const nameKey = optionalText(req.name)
  const specKey = optionalText(req.spec)
  if (idKey === null && nameKey === null && specKey === null) {
    return { ok: false, code: 'bad-request', message: '缺少目录 id、name 或 spec。' }
  }
  const pick = (pred, via) => {
    const hits = list.filter(pred)
    if (hits.some(hit => hit.ambiguous)) return { ok: false, code: 'ambiguous', message: '目录 ID 重复，无法确定目标。', ambiguous: true }
    if (hits.length === 1) return { ok: true, item: hits[0], target: catalogTargetOf(hits[0]), via, ambiguous: false }
    if (hits.length > 1) return { ok: false, code: 'ambiguous', message: '目录里有多个条目匹配这个身份，无法确定目标。', ambiguous: true }
    return null
  }
  const norm = (v) => (optionalText(v) === null ? null : optionalText(v).toLowerCase())
  // 1) 目录 ID（大小写精确优先，再大小写不敏感）。显式给了 id 就必须命中这个 id：不回退显示名/其它条目。
  if (idKey !== null) {
    const exact = pick((item) => optionalText(item.id) === idKey, 'id')
    if (exact !== null) return exact
    const ci = pick((item) => norm(item.id) === norm(idKey), 'id')
    if (ci !== null) return ci
    return { ok: false, code: 'not-in-catalog', message: '目录里没有这个 id 对应的条目。' }
  }
  // 1b) name 入参若就是目录 id（owner/name 形态）→ 按目录 ID 解析（兼容旧 {name: 'owner/repo'} 调用）
  if (nameKey !== null && idKey === null) {
    const idHit = pick((item) => norm(item.id) === norm(nameKey), 'id')
    if (idHit !== null) return idHit
  }
  // 2) 规范化 npm 包名（含 scope 保留；只按 name 比对包名，不看显示名）。
  if (nameKey !== null && specKey === null) {
    const npmHit = pick((item) => optionalText(item.npm) !== null && norm(item.npm) === norm(nameKey), 'npm')
    if (npmHit !== null) return npmHit
  } else if (specKey !== null && parseRepoIdentity(specKey) === null) {
    const specNpm = pick((item) => optionalText(item.npm) !== null && norm(item.npm) === norm(specKey), 'npm')
    if (specNpm !== null) return specNpm
  }
  // 3) Git 仓库身份（url 或 spec 里解析；要求同仓库；目录里给出完整 commit 才算可信键）
  const probeRepo = specKey !== null ? parseRepoIdentity(specKey) : parseRepoIdentity(nameKey)
  if (probeRepo !== null) {
    const repoHit = pick((item) => {
      const r = itemRepoIdentity(item) ?? parseRepoIdentity(item.spec)
      if (r === null) return false
      if (r.repoKey !== probeRepo.repoKey) return false
      // 子目录：探针给了子目录就必须相等（同仓库不同子目录是不同插件）；探针没给则要求目录侧也没给或接受目录侧子目录？
      if (probeRepo.path !== null) return (r.path ?? '').toLowerCase() === probeRepo.path.toLowerCase()
      return true
    }, 'repo')
    if (repoHit !== null) return repoHit
  }
  // 4) 目录 spec 精确匹配（旧接口的 spec 查询键；只用来定位条目，不把客户端 spec 当安装目标）。
  if (specKey !== null) {
    const specHit = pick((item) => norm(item.spec) === norm(specKey) || norm(item.npm) === norm(specKey) || norm(item.url) === norm(specKey) || norm(item.tarball) === norm(specKey), 'spec')
    if (specHit !== null) return specHit
    return { ok: false, code: 'not-in-catalog', message: '目录里没有这个 spec 对应的条目。' }
  }
  // 5) 显示名：仅唯一时建议（记录 via:'name-suggestion'，不是可信键；提交时必须落到目录 id）
  if (nameKey !== null) {
    const byName = list.filter((item) => norm(item.name) === norm(nameKey))
    if (byName.length === 1) return { ok: true, item: byName[0], target: catalogTargetOf(byName[0]), via: 'name-suggestion', ambiguous: false }
    if (byName.length > 1) return { ok: false, code: 'ambiguous', message: '目录里有多个插件叫这个名字，无法确定要操作哪一个。', ambiguous: true }
  }
  return { ok: false, code: 'not-in-catalog', message: '目录里没有这个插件。' }
}

/** 目标身份指纹：目录一旦改动目标（版本/来源/能力扫描结果），指纹变化 → 已发出的确认作废。 */
export function targetFingerprint(item) {
  const t = catalogTargetOf(item)
  if (t === null) return null
  const repo = t.repo
  return {
    id: t.id,
    kind: t.kind,
    npm: t.npm,
    version: t.npmVersion ?? t.version,
    repo: repo === null ? null : repo.repoKey + (repo.path === null ? '' : '#' + repo.path.toLowerCase()),
    commit: t.commit,
    spec: t.spec,
    tarball: t.tarball,
    capabilities: Array.isArray(item.capabilities) ? item.capabilities : null,
    capabilityRedLines: Array.isArray(item.capabilityRedLines) ? item.capabilityRedLines : null,
    capabilityCheckedAt: optionalText(item.capabilityCheckedAt)
  }
}

/** 风险三态（目录能力扫描，不代表安全认证）： */
export function riskStatusOf(item) {
  const capabilities = Array.isArray(item?.capabilities) ? item.capabilities : null
  const redLines = Array.isArray(item?.capabilityRedLines) ? item.capabilityRedLines : null
  const checkedAt = optionalText(item?.capabilityCheckedAt) ?? null
  if (capabilities === null && redLines === null) return { state: 'unscanned', redLines: [], checkedAt }
  if (redLines !== null && redLines.length > 0) return { state: 'found', redLines: redLines.slice(0, 20), checkedAt }
  return { state: 'none-found', redLines: [], checkedAt }
}

function normalizedKey(value) {
  const text = optionalText(value)
  return text === null ? null : text.toLowerCase()
}

/**
 * 匹配索引（契约 §2.3）。按身份可信度分三层，**歧义不猜**：
 *
 *  - `npmKeys`：npm 名（含 scope）是唯一身份；
 *  - `sharedKeys`：`owner/repo` 与 `@owner/repo`——这两个键可能对应**同一仓库的多个子插件**
 *    （真实目录里 `DamonKoy/dsh-web-ui#dsh-aionui-panel`、`#dsh-liangshen`… 十行同属一个仓库），
 *    装了那个仓库就等于装了它们，所以这类键存**一组**条目，命中时全部标为已安装；
 *  - `nameKeys`：裸的 `repo` 名——不同 owner 可能重名（`AKIRACOD/dsh-drag-and-drop` vs
 *    `bill9109/dsh-drag-and-drop`），冲突时标记歧义、不匹配（宁可不显示，也不能指错人）。
 *
 * `@owner/仓库名` 也是「从 git 地址安装、package.json 的 name 带 scope」的合法场景所必需：
 * `dsh plugin add https://github.com/bycall/xxx` 装出来的包常叫 `@bycall/xxx`，而目录里那条的
 * `npm` 是无 scope 的 `xxx`（真实目录 1431 条是这种形态）。
 *
 * **但不能反过来「把 bundle 的 scope 剥掉去查」**：那会让目录里根本不存在的 `@随便/xxx`
 * 命中 `npm === xxx` 的**另一个包**（假「已安装/可更新」，点更新还会装错包）。
 * 差别就在 **owner 要不要对上**。
 */
function buildMatchIndex(plugins) {
  const npmKeys = new Map()
  const sharedKeys = new Map()
  // 裸仓库名：只有「同一个仓库的多条」才共享；**不同仓库**（不同 owner）争用同名时才判歧义。
  const nameKeys = new Map()
  const put = (index, key, item, { exclusive = true } = {}) => {
    const normalized = normalizedKey(key)
    if (normalized === null) return
    if (exclusive) {
      const existing = index.get(normalized)
      if (existing === undefined) index.set(normalized, item)
      else if (existing !== item) index.set(normalized, AMBIGUOUS)
      return
    }
    // 共享键（同一仓库的多个条目）：存一组，**不**因多条目而判歧义。
    const list = index.get(normalized)
    if (list === undefined) index.set(normalized, [item])
    else if (list !== AMBIGUOUS && !list.includes(item)) list.push(item)
  }
  /** 裸仓库名：同一个仓库的多条共享，不同仓库争用则歧义（`AKIRACOD/x` vs `bill9109/x`）。 */
  const putBareName = (repo, repoKey, item) => {
    // **必须用 normalizedKey 当键**：查表一律走 lookupKey，而它会把探针小写化
    // （`normalizedKey`）。这里若直接用原始 repo 名当键，含大写字母的仓库名
    // （真实目录里 88 个，如 `bill277048-hash/DSH-model-router`）永远查不到自己；
    // 更糟的是小写探针会命中**另一个** owner 的同名小写仓库，把别人的包标成
    // 「已安装 / 可更新」——正是本文件注释里明令禁止的「指错人」。
    // 实测（真实 4412 条）：这 88 个里 0 个命中自己、5 个标错到别的插件。
    const key = normalizedKey(repo)
    if (key === null) return
    const existing = nameKeys.get(key)
    if (existing === undefined) {
      nameKeys.set(key, { repoKey, items: [item] })
      return
    }
    if (existing === AMBIGUOUS) return
    if (existing.repoKey !== repoKey) {
      nameKeys.set(key, AMBIGUOUS)
      return
    }
    if (!existing.items.includes(item)) existing.items.push(item)
  }
  for (const item of plugins) {
    const owner = optionalText(item.owner)
    // monorepo 子插件的 `name` 形如 `dsh-gungnir#dsh-plugin`（`#` 后是子目录名），
    // 仓库名是 `#` 之前那段——带 owner 的别名要按仓库名注册，否则 @owner/repo 对不上。
    const rawName = optionalText(item.name)
    const base = rawName === null ? null : rawName.split('#')[0].trim()
    if (owner !== null && base !== null && base !== '') {
      // 带 owner 的别名对两类条目都注册：npm 条目与仓库条目都可能被「@owner/名字」装进来。
      put(sharedKeys, `@${owner}/${base}`, item, { exclusive: false })
    }
    if (optionalText(item.npm) !== null) {
      put(npmKeys, item.npm, item)
      continue
    }
    const segments = repoSegments(item.url)
    if (segments === null || segments.length < 2) continue
    const repo = segments[1]
    const repoKey = normalizedKey(`${segments[0]}/${repo}`)
    put(sharedKeys, `${segments[0]}/${repo}`, item, { exclusive: false })
    put(sharedKeys, `@${segments[0]}/${repo}`, item, { exclusive: false })
    putBareName(repo, repoKey, item)
  }
  // 预建 git 仓库+子目录 → 条目列表索引，matchBundle 查询时 O(1) 命中，绝不每次全表 filter + URL 解析。
  const repoPathKeys = new Map()
  for (const item of Array.isArray(plugins) ? plugins : []) {
    const r = itemRepoIdentity(item)
    if (r === null) continue
    const key = r.repoKey + '#' + (r.path === null ? '' : r.path.toLowerCase())
    const list = repoPathKeys.get(key)
    if (list === undefined) repoPathKeys.set(key, [item])
    else list.push(item)
  }
  return { npmKeys, sharedKeys, nameKeys, repoPathKeys }
}

/** 索引里被标记为歧义的键：存在但不是唯一候选。 */
const AMBIGUOUS = Symbol('ambiguous-repo-key')

function lookupKey(index, key) {
  const normalized = normalizedKey(key)
  if (normalized === null) return null
  const hit = index.get(normalized)
  if (hit === undefined || hit === AMBIGUOUS) return null
  // 裸仓库名存的是 { repoKey, items }：同一个仓库的多条一起返回。
  return hit !== null && typeof hit === 'object' && Array.isArray(hit.items) ? hit.items : hit
}

/**
 * bundle → 目录条目（契约 §2.3）。返回**数组**：共享键（同一仓库的多个子插件）会一次命中多条。
 *
 * 顺序即可信度：npm 名 → `owner/repo` / `@owner/repo`（共享）→ 裸仓库名。
 * **不再剥 scope 再查**：`@unknownorg/foo` 与目录里的 `foo` 是两个不同的包，
 * 拿它去命中「npm 恰好叫 foo」的条目会让用户看到假的「已安装 / 可更新」，
 * 点更新还会装成另一个包（实测 1431 条无 scope 条目会被任意 `@随便/同名` 撞上）。
 */
function matchBundle(index, bundle) {
  if (bundle === null || typeof bundle !== 'object') return []
  // 0) 宿主回读的仓库身份（source 是 git 地址时）：同仓库且子目录一致 → 精确命中（优先于包名，因为子目录包名常与仓库名不同）。
  const installedRepo = installedRepoIdentity(bundle)
  if (installedRepo !== null && index.repoPathKeys) {
    const pathSuffix = '#' + (installedRepo.path === null ? '' : installedRepo.path.toLowerCase())
    const candidates = index.repoPathKeys.get(installedRepo.repoKey + pathSuffix)
    if (candidates !== undefined) return candidates
  }
  const name = optionalText(bundle.name)
  if (name === null) return []
  const npm = lookupKey(index.npmKeys, name)
  if (npm !== null) return [npm]
  const shared = lookupKey(index.sharedKeys, name) ?? lookupKey(index.nameKeys, name)
  if (shared === null) return []
  return Array.isArray(shared) ? shared : [shared]
}

/**
 * 匹配索引的按数组身份记忆化（只留最新一份，所以不叫缓存）。
 *
 * 为什么：buildMatchIndex 要遍历整份目录，真实规模（4412 条）量到 **约 12ms**。
 * 而它是**按同一个缓存快照数组反复重建**的：防抖落定后的每次 /catalog 都调一次
 * joinInstalled（翻页、改排序同理），/installed 里 joinBundles 还要再建一次。
 * 这些 12ms 都烧在宿主的事件循环上（它同时还在跑流式输出）。
 * 快照数组是不可变的（lib 内没有任何原地改写，createCatalogCache 换目录时整个替换
 * 数组），所以身份相同的数组 → 索引必然相同。
 *
 * 为什么按**数组身份**而不是把 WeakMap 键在条目对象上：joinInstalled 每次请求都用
 * `{...item}` 造新对象，键在条目上的缓存永远命中不了；而快照数组本身是稳定引用。
 * 「目录刷新后必须重建」由身份天然保证——新数组就是新键，不需要额外失效逻辑。
 *
 * 为什么不做成无界 Map：只留最新一份，被替换掉的旧索引交给 GC。
 */
let indexMemoKey = null
let indexMemoValue = null
// 仅记住影响安装标记的字段，宿主既可能每次返回新数组，也可能原地修改旧对象。
function bundleState(bundle) {
  return {
    name: optionalText(bundle?.name),
    version: optionalText(bundle?.version),
    enabled: bundle?.enabled === true,
    update: optionalText(bundle?.update),
    source: optionalText(bundle?.source),
    gitSpec: optionalText(bundle?.gitSpec)
  }
}

function sameBundleState(a, b) {
  return a.name === b.name && a.version === b.version && a.enabled === b.enabled &&
    a.update === b.update && a.source === b.source && a.gitSpec === b.gitSpec
}

export function pinnedGitSpec(value) {
  const spec = optionalText(value)
  if (!spec || !/^[^#]+#(?:path:[^&#]+&[a-f\d]{40}|[a-f\d]{40}(?:&path:[^&#]+)?)$/i.test(spec)) return null
  return spec
}

// DSH 只在允许更新时提供 update。不能从目录里的版本或 npm 字段推断宿主能力。
function updateInfo(bundle, item) {
  const newer = isUpdateAvailable(bundle?.version, item?.version)
  const update = bundle?.update
  if (!newer) {
    return { updateAvailable: false, updateBlocked: null, gitSpec: update === 'git' ? pinnedGitSpec(item?.url) : null }
  }
  if (item?.ambiguous || !item?.spec) return { updateAvailable: false, updateBlocked: 'unsupported', gitSpec: null }
  if (update === 'git') {
    const gitSpec = pinnedGitSpec(item?.url)
    if (gitSpec === null) return { updateAvailable: false, updateBlocked: 'git-commit', gitSpec: null }
    const installed = installedRepoIdentity(bundle)
    if (installed === null) return { updateAvailable: false, updateBlocked: 'source-unknown', gitSpec }
    const target = itemRepoIdentity(item)
    if (!sameRepoIdentity(installed, target)) return { updateAvailable: false, updateBlocked: 'source-mismatch', gitSpec }
    return { updateAvailable: true, updateBlocked: null, gitSpec }
  }
  if (update === 'registry') {
    if (!item?.npm || normalizedKey(item.npm) !== normalizedKey(bundle?.name)) {
      return { updateAvailable: false, updateBlocked: 'source-mismatch', gitSpec: null }
    }
    const source = optionalText(bundle?.source)
    if (source !== null) {
      const sourceName = registrySourceName(source)
      if (sourceName !== normalizedKey(item.npm)) {
        return { updateAvailable: false, updateBlocked: 'source-mismatch', gitSpec: null }
      }
    }
    return { updateAvailable: true, updateBlocked: null, gitSpec: null }
  }
  return { updateAvailable: false, updateBlocked: 'unsupported', gitSpec: null }
}

let joinedMemoKey = null
let joinedMemoValue = null

function matchIndexFor(plugins) {
  if (indexMemoKey === plugins && indexMemoValue !== null) return indexMemoValue
  const index = buildMatchIndex(plugins)
  indexMemoKey = plugins
  indexMemoValue = index
  return index
}

/**
 * 契约 §2.2：已安装信息 join。返回新数组，不改动缓存里的原对象
 * （缓存被复用，任何原地写入都会污染后续请求）。
 */
export function joinInstalled(plugins, bundles) {
  const list = Array.isArray(plugins) ? plugins : []
  const states = Array.isArray(bundles) ? Array.from(bundles, bundleState) : []
  if (joinedMemoKey?.plugins === list && joinedMemoKey.states.length === states.length &&
      states.every((state, i) => sameBundleState(state, joinedMemoKey.states[i]))) {
    return joinedMemoValue
  }
  const index = matchIndexFor(list)
  const matched = new Map()
  for (const bundle of states) {
    // 一个 bundle 可能对应同一仓库的多个条目（多子插件仓库）：全部标为已安装。
    for (const item of matchBundle(index, bundle)) {
      if (!matched.has(item)) matched.set(item, bundle)
    }
  }
  const joined = list.map((item) => {
    const bundle = matched.get(item)
    if (bundle === undefined) {
      return Object.assign(Object.create(null), item, { installed: false, installedVersion: null, enabled: null, updateAvailable: false })
    }
    const installedVersion = optionalText(bundle.version)
    return {
      ...item,
      installed: true,
      installedVersion,
      enabled: bundle.enabled === true,
      installedName: bundle.name,
      ...updateInfo(bundle, item)
    }
  })
  joinedMemoKey = { plugins: list, states }
  joinedMemoValue = joined
  return joined
}

/** 契约 §2.3：bundle 视角的 join，补 latest / updateAvailable / updateSpec。
 *  一个 bundle 命中同一仓库的多个条目时取**最高**目录版本（那个仓库里最新的那个）。
 *
 *  `updateSpec` 是**这条目录条目真正该用的安装 spec**（npm → 仓库地址），
 *  客户端「更新」必须用它，不能拿 bundle 名顶替：
 *
 *    宿主 install() 对显式 spec 只做 `sameKey(item.spec|item.npm|item.url, spec)`
 *    精确匹配，**不认 item.name**；而 matchBundle（决定「哪条算可更新」）是认 name 的。
 *    两处口径不一致，于是「npm 为空、只有仓库地址」的条目（实测真实目录 5786 条里
 *    **2819 条**）在页面上显示「更新到 x.y.z」，点下去发的是包名 → 宿主匹配不上
 *    → 400 not-in-catalog，更新永远失败。
 *
 *  不修在宿主匹配上（把 name 加进匹配键）是有意的：显式 spec 分支是安全约束，
 *  保证「装什么」只能落在目录里已有的条目上；name 有重名（真实目录里 dsh-pua
 *  属于两个 owner），按 name 猜就会装错包。把 spec 从**匹配到的那条**带出去，
 *  既修好更新，又让目标仍是唯一确定的。
 *
 *  取不到（没匹配上 / 该条目不可安装）时是 null，客户端据此退回旧行为。 */
export function joinBundles(bundles, plugins) {
  const list = Array.isArray(bundles) ? bundles : []
  const index = matchIndexFor(Array.isArray(plugins) ? plugins : [])
  return list.map((bundle) => {
    const hits = matchBundle(index, bundle)
    let latest = null
    let target = null
    for (const item of hits) {
      if (item.version === null || item.version === undefined) continue
      // 严格大于才换：并列时保留先出现的，结果对输入顺序不敏感（与 latest 同一条）。
      if (latest === null || compareVersions(item.version, latest) === 1) {
        latest = item.version
        target = item
      }
    }
    // UPDATE-01：可更新行需要的展示信息（风险三态与来源链接只取自匹配到的目录条目，不伪造）。
    const risk = target ? riskStatusOf(target) : { state: 'unscanned' }
    let changesLink = null
    let changesKind = null
    if (target) {
      const repo = itemRepoIdentity(target)
      if (repo !== null && repo.host === 'github.com') {
        changesLink = 'https://github.com/' + encodeURIComponent(repo.owner) + '/' + encodeURIComponent(repo.repo) + '/releases'
        changesKind = 'project' // 不能确定 tag 前缀，只给项目发布页，不拼 /tag/vX.Y.Z
      } else if (target.npm !== null) {
        changesLink = 'https://www.npmjs.com/package/' + target.npm
        changesKind = 'project'
      }
    }
    return {
      ...bundle,
      latest,
      ...updateInfo(bundle, target),
      updateSpec: optionalText(target?.spec),
      catalogUrl: optionalText(target?.url),
      catalogId: optionalText(target?.id),
      catalogCategory: target ? optionalText(target.category) : null,
      riskState: target ? risk.state : null,
      changesLink,
      changesKind
    }
  })
}

function classifyFetchError(error, timeoutMs) {
  const code = typeof error?.code === 'string' ? error.code : ''
  const timedOut =
    error?.name === 'TimeoutError' ||
    error?.name === 'AbortError' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT'
  return timedOut
    ? { ok: false, kind: 'timeout', reason: `超时（${Math.round(timeoutMs / 1000)}s）` }
    : { ok: false, kind: 'network', reason: `请求失败：${describeError(error)}` }
}

function describeError(error) {
  if (error === null || error === undefined) return '未知错误'
  const message = typeof error.message === 'string' && error.message !== '' ? error.message : String(error)
  return message.length > 200 ? `${message.slice(0, 200)}…` : message
}

/**
 * 目录缓存：TTL 10 分钟；并发抓取共用同一个 in-flight Promise；
 * 失败时保留旧缓存并置 stale；完全无缓存时返回错误码而不是空目录。
 * 每个源只试一次——源列表（镜像 → npm 官方 → 官方 URL）本身就是重试。
 *
 * OPT-2（2026-12-30）新增三件事，都不改变上面的失败语义：
 *
 *  1. **分片 sha256 增量复用**。实例内维护 `shardCache`（键 `<id>.<part>`，值
 *     `{ sha256, plugins }`）传给 readCatalogFromShards：清单里 sha256 没变的分片
 *     不发 HTTP、不重算哈希、不重复 JSON.parse/校验。全部分片命中（`result.reused`）
 *     时**跳过 normalizeCatalog**，直接复用上一次的规范化快照（只刷新 fetchedAt）。
 *     分片清单与单体 URL 源带 ETag/If-None-Match：304 复用缓存并刷新 fetchedAt。
 *
 *  2. **stale-while-revalidate**。TTL 到期且已有缓存时，`ensure()` **立即返回旧缓存**
 *     （`revalidating: true`），后台触发 fetchCatalog（复用同一个 `inflight`）；
 *     后台成功后换上新快照，失败则把旧缓存标 `stale: true` 并记 lastFailure（下一次
 *     请求会按冷却窗口退避）。`refresh()` 仍然是同步强刷：等待到底、失败如实报错。
 *
 *  3. 可观测：`refreshing()` 返回后台/同步抓取是否在飞；`ensure()` 在 SWR 路径上带
 *     `revalidating: true`；缓存快照上的 `stale` / `error` 语义与以前一致。
 */
export function createCatalogCache(options = {}) {
  const fetchImpl = typeof options.fetch === 'function' ? options.fetch : globalThis.fetch
  const env = options.env ?? process.env
  const now = typeof options.now === 'function' ? options.now : Date.now
  const ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : CACHE_TTL_MS
  const cooldownMs = Number.isFinite(options.failureCooldownMs) ? options.failureCooldownMs : FAILURE_COOLDOWN_MS
  const explicitSources = Array.isArray(options.sources) ? options.sources : null
  const explicitSource = optionalText(options.source)
  const singleTimeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : CUSTOM_URL_TIMEOUT_MS

  let current = null
  let inflight = null
  let lastFailure = null
  // OPT-2：跨刷新复用的分片缓存（键 `<id>.<part>`，值 { sha256, bytes, etag, plugins }）与
  // 条件请求缓存（分片清单 ETag/清单对象；单体 URL 的 ETag/raw）。
  // 用 let + invalidate 时整体换新对象：在飞的抓取拿到的是旧对象引用，其写入随旧对象
  // 一起被丢弃——不会把 invalidate 之前的数据悄悄写回新缓存。
  let shardCache = Object.create(null)
  let manifestCache = Object.create(null)
  let urlCache = new Map()
  // 上一次成功归一化的快照（内容未变且来源一致时可复用）。
  let lastSnapshot = null
  // invalidate() 的代数：后台再验证若跨过一次 invalidate 就不得回写缓存。
  let epoch = 0

  const sourcesOf = () => {
    if (explicitSources !== null) return explicitSources
    if (explicitSource !== null) {
      return [
        {
          kind: 'url',
          url: explicitSource,
          timeoutMs: singleTimeoutMs,
          label: explicitSource,
          short: hostOf(explicitSource)
        }
      ]
    }
    return resolveSources(env)
  }

  /** 首个源的展示名，仅供诊断日志使用（/status 已不再报「当前源」）。 */
  const sourceLabel = () => {
    const list = sourcesOf()
    return list.length > 0 ? list[0].label : DEFAULT_SOURCE
  }

  /**
   * URL 源（单片 plugins.json 或 `<base>/index.json`）。
   *
   * ETag / If-None-Match（OPT-2）：缓存层按 URL 记住上次响应的 ETag 与解析结果
   * （`urlCache`：Map<url, { etag, raw }>）。带了 ETag 的源在下次请求里发
   * `if-none-match`；**304 直接复用上次的 raw** 并刷新 fetchedAt（由上层做），
   * 不重读正文、不重新解析。没有 ETag 的源行为与以前完全一致。
   */
  async function readUrlSource(source) {
    if (typeof fetchImpl !== 'function') {
      return { ok: false, kind: 'network', reason: '当前运行环境没有 fetch' }
    }
    const urlKey = String(source.url)
    const cached = urlCache.get(urlKey) ?? null
    const headers = { accept: 'application/json' }
    const conditional = cached !== null && typeof cached.etag === 'string' && cached.etag !== ''
    if (conditional) headers['if-none-match'] = cached.etag
    let response
    try {
      // 只发 GET、不带凭据、不落盘。
      response = await fetchImpl(source.url, {
        method: 'GET',
        redirect: 'follow',
        credentials: 'omit',
        headers,
        signal: timeoutSignal(source.timeoutMs)
      })
    } catch (error) {
      return classifyFetchError(error, source.timeoutMs)
    }
    if (response === null || response === undefined || typeof response.ok !== 'boolean') {
      return { ok: false, kind: 'network', reason: '响应无法识别' }
    }
    if (response.status === 304 && conditional) {
      // 304：正文为空，复用上次的 raw（它当初已通过 JSON.parse 与 validateCatalogPayload）。
      // ETag 若被服务端换掉，记新的；没有就保留旧的。
      const nextEtag = etagOf(response)
      if (nextEtag !== null) cached.etag = nextEtag
      return { ok: true, raw: cached.raw, label: source.url, notModified: true }
    }
    if (response.ok !== true) {
      return { ok: false, kind: response.status >= 500 ? 'http' : 'http-4xx', reason: `HTTP ${response.status}` }
    }
    let body
    try {
      // 有界读取（审查任务 1）：以前这里 text() 没有字节上限，远端在超时前持续喂数据
      // 就能把任意大的正文吸进宿主内存。超限 = **该源失败**（进 attempts、试下一个源），
      // 绝不能把超限正文当成空目录——那会把「源坏了」伪装成「没有插件」。
      const read = await readBoundedBody(response, { maxBytes: MAX_CATALOG_JSON_BYTES })
      if (read.ok !== true) {
        return { ok: false, kind: read.kind, reason: read.reason }
      }
      body = read.value
    } catch (error) {
      return classifyFetchError(error, source.timeoutMs)
    }
    if (looksLikeHtml(body)) {
      return { ok: false, kind: 'not-json', reason: '返回的是网页（HTML）而不是 JSON' }
    }
    let raw
    try {
      raw = JSON.parse(body)
    } catch {
      return { ok: false, kind: 'not-json', reason: '正文不是合法 JSON' }
    }
    const etag = etagOf(response)
    if (etag !== null) urlCache.set(urlKey, { etag, raw })
    else urlCache.delete(urlKey)
    return { ok: true, raw, label: source.url }
  }

  /** 所有源都失败时，把「试过哪些源、各自为什么失败」写进文案，并给出两条出路。 */
  function toFailure(attempts) {
    const tried = attempts.map((attempt) => `${attempt.short ?? attempt.label}：${attempt.reason}`).join('；')
    const fix = '可以设 DSHM_REGISTRY_URL 指向你自己的 plugins.json，或设 DSHM_NPM_MIRROR 换一个 npm 镜像。'
    if (attempts.length === 0) {
      return { ok: false, code: 'catalog-unavailable', status: 502, message: '没有可用的目录源。', hint: fix, attempts }
    }
    const allTimeout = attempts.every((attempt) => attempt.kind === 'timeout')
    if (allTimeout) {
      return {
        ok: false,
        code: 'catalog-timeout',
        status: 504,
        message: '所有目录源都超时了。',
        hint: `依次试过 ${tried}。网络可能不通或源站很慢；稍后点「刷新目录」重试，上次的目录结果仍会展示。${fix}`,
        attempts
      }
    }
    return {
      ok: false,
      code: 'catalog-unavailable',
      status: 502,
      message: '所有目录源都取不到数据。',
      hint: `依次试过 ${tried}。检查网络后点「刷新目录」重试。${fix}`,
      attempts
    }
  }

  async function fetchCatalog() {
    const attempts = []
    for (const source of sourcesOf()) {
      let result
      if (source.kind === 'npm') {
        result = await readCatalogFromNpm(source, { fetch: fetchImpl })
      } else if (source.kind === 'shards') {
        const manifestUrl = source.manifestUrl ?? source.url
        // 每个清单地址一份条件请求缓存（ETag + 上次清单对象）。
        let manifestState = manifestCache[manifestUrl]
        if (manifestState === undefined) manifestState = manifestCache[manifestUrl] = { etag: null, manifest: null }
        result = await readCatalogFromShards({
          fetch: fetchImpl,
          manifestUrl,
          label: source.label,
          shardCache,
          manifestCache: manifestState
        })
      } else {
        result = await readUrlSource(source)
      }
      if (result.ok === true) {
        const validation = validateCatalogPayload(result.raw)
        if (validation.ok === true) {
          return {
            ok: true,
            raw: result.raw,
            source: result.label ?? source.label,
            // OPT-2：分片源全部分片 sha256 命中 ⇒ 上层跳过 normalizeCatalog，直接复用快照。
            reused: result.reused === true,
            notModified: result.notModified === true
          }
        }
        attempts.push({ label: source.label, short: source.short, kind: 'invalid', reason: `结构不符：${validation.message}` })
        continue
      }
      attempts.push({ label: result.label ?? source.label, short: source.short, kind: result.kind, reason: result.reason })
    }
    return toFailure(attempts)
  }

  /** 把一次成功的抓取结果落成快照。reused（分片全命中）时跳过 normalizeCatalog。 */
  function acceptSuccess(result) {
    // 并发等待者拿到的是**同一个** result 对象：只让第一个归一化，其余复用同一份快照。
    // 不这么做的话，N 个并发调用会对同一份 raw 各跑一次 normalizeCatalog（每次约 2.5ms
    // 同步 CPU），而且各造一份新的 plugins 数组——按数组身份记忆化的 matchIndexFor
    // 会被每一份新数组逐个击破，等于没缓存。冷启动瞬间客户端会并发打好几个接口。
    if (result.normalized === undefined) {
      const fetchedAtMs = now()
      // 内容未变（304 复用 raw，或分片 sha256 全命中）且来源相同 ⇒ 复用旧快照的
      // plugins/categories，只刷新 fetchedAt——不重新 normalizeCatalog。
      const contentUnchanged = result.reused === true || result.notModified === true
      const reusedSnapshot =
        contentUnchanged &&
        lastSnapshot !== null &&
        lastSnapshot.source === result.source
          ? lastSnapshot
          : null
      if (reusedSnapshot !== null) {
        result.normalized = {
          ...reusedSnapshot,
          fetchedAt: new Date(fetchedAtMs).toISOString(),
          fetchedAtMs,
          stale: false,
          error: null
        }
      } else {
        result.normalized = {
          ...normalizeCatalog(result.raw, { source: result.source }),
          fetchedAt: new Date(fetchedAtMs).toISOString(),
          fetchedAtMs,
          stale: false,
          error: null
        }
      }
    }
    current = result.normalized
    // 任何一次成功快照都可作为下次「内容未变」时的复用基线（来源需一致）。
    lastSnapshot = result.normalized
    lastFailure = null
    return { ok: true, cache: current }
  }

  /** 把一次失败的抓取结果记进 lastFailure，并按语义决定「保留旧缓存」还是「如实报错」。 */
  function acceptFailure(result, force) {
    lastFailure = {
      at: now(),
      code: result.code,
      status: result.status,
      message: result.message,
      hint: result.hint,
      attempts: result.attempts
    }
    if (current !== null) {
      // 契约 §2.2 / §2.7：失败保留旧缓存并置 stale，但显式刷新要如实报错。
      current = { ...current, stale: true, error: result.code }
      if (force === true) {
        return {
          ok: false,
          code: result.code,
          status: result.status,
          message: result.message,
          hint: result.hint,
          attempts: result.attempts
        }
      }
      return { ok: true, cache: current, staleFallback: true, error: result.code, attempts: result.attempts }
    }
    return {
      ok: false,
      code: result.code,
      status: result.status,
      message: result.message,
      hint: result.hint,
      attempts: result.attempts
    }
  }

  /** 取一个在飞（或新建）的抓取 Promise；并发抓取共用同一个，契约 §3.4。 */
  function flight() {
    if (inflight === null) {
      // 并发抓取共用同一个 Promise：契约 §3.4 明确要求，也避免同一瞬间把整份源列表打一遍。
      inflight = fetchCatalog().finally(() => {
        inflight = null
      })
    }
    return inflight
  }

  /**
   * 后台再验证（stale-while-revalidate）：不阻塞调用方，复用 inflight，
   * 结果走 acceptSuccess/acceptFailure。Promise 永不 reject（fetchCatalog 本身结构化返回）。
   */
  function revalidate() {
    const startedEpoch = epoch
    return flight().then(
      (result) => {
        // 期间被 invalidate 过：这次后台结果作废，不能把旧目录写回刚清空的缓存。
        if (startedEpoch !== epoch) return { ok: false, code: 'invalidated' }
        return result.ok === true ? acceptSuccess(result) : acceptFailure(result, false)
      },
      (error) => {
        // fetchCatalog 结构化返回失败，正常不会走到这里；真抛了也不能变成未处理的 rejection。
        if (startedEpoch !== epoch) return { ok: false, code: 'invalidated' }
        lastFailure = {
          at: now(),
          code: 'catalog-unavailable',
          status: 502,
          message: '目录抓取异常。',
          hint: `${describeError(error)}`,
          attempts: []
        }
        if (current !== null) current = { ...current, stale: true, error: 'catalog-unavailable' }
        return { ok: false, code: 'catalog-unavailable' }
      }
    ).catch(() => ({ ok: false, code: 'catalog-unavailable' }))
  }

  async function load(force) {
    if (force !== true) {
      const fresh = current !== null && current.stale !== true && now() - current.fetchedAtMs < ttlMs
      if (fresh) return { ok: true, cache: current, cached: true }
      if (lastFailure !== null && now() - lastFailure.at < cooldownMs) {
        if (current !== null) {
          return { ok: true, cache: current, staleFallback: true, error: lastFailure.code, attempts: lastFailure.attempts }
        }
        return {
          ok: false,
          code: lastFailure.code,
          status: lastFailure.status,
          message: lastFailure.message,
          hint: lastFailure.hint,
          attempts: lastFailure.attempts
        }
      }
      // OPT-2 stale-while-revalidate：TTL 到期（或上次失败后已过冷却）且已有缓存时，
      // **立即返回旧缓存**并让后台去拉新——不阻塞当前请求。刷新结果（成功换新 /
      // 失败标 stale）由后台的 acceptSuccess/acceptFailure 落地，下一次请求看到。
      // 同一时刻的并发 ensure() 都走这里、都复用同一个 inflight，不会重复抓取。
      if (current !== null) {
        revalidate()
        // 注意：这里不带 staleFallback——那是「失败后回退」的标记；SWR 是正常的
        // 后台再验证，本次只是立即返回旧缓存（revalidating:true）。
        return { ok: true, cache: current, revalidating: true }
      }
    }

    const result = await flight()
    if (result.ok === true) return acceptSuccess(result)
    return acceptFailure(result, force)
  }

  return {
    /** 首个源的展示名，仅供日志诊断。 */
    source: sourceLabel,
    /** 当前生效的完整源列表，按尝试顺序。 */
    sources: sourcesOf,
    /** 同步读取缓存；没有缓存时返回 null。 */
    peek: () => current,
    ensure: () => load(false),
    refresh: () => load(true),
    /** OPT-2 可观测：是否有抓取在飞（SWR 后台再验证或同步刷新），供 /status 或日志使用。 */
    refreshing: () => inflight !== null,
    invalidate: () => {
      epoch += 1
      current = null
      lastFailure = null
      lastSnapshot = null
      shardCache = Object.create(null)
      manifestCache = Object.create(null)
      urlCache = new Map()
    },
    config: { ttlMs, cooldownMs }
  }
}
