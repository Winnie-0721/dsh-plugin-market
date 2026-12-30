/**
 * 市场自身的更新通道。
 *
 * 四个源都试，顺序按「新鲜度」排（2026-10-04 在本机实测，不用代理）：
 *
 *   1. GitHub Releases API：`releases/latest` 立刻返回最新标签（1.6s / 450ms），是权威且最新的。
 *      **v1.1.6 起 releases/ 目录已从仓库移除**（打包产物只挂 GitHub Release 附件，回退也从那里下载），
 *      所以这一源不再依赖仓库里的 index.json：附件元数据自带 sha256（`digest`）与字节数（`size`），
 *      条目当场组装；附件缺 digest 时才退回老路（该标签的 releases/index.json，v1.1.5 及更早的标签仍带）。
 *      代价是**匿名限流 60 次/小时/IP**，且会与机器上其它 GitHub 客户端共享这个额度；
 *      被限流时返回 403，我们把它当成该源失败，继续往下走。10 分钟缓存把点击量封在 ~6 次/小时。
 *   2. jsDelivr 标签列表：不限流、CDN 缓存、85–2100ms，但**列表会滞后**——
 *      实测发布一小时后它仍然只有旧版本。
 *   3. jsDelivr `@main` 的 releases/index.json：同样是缓存，实测滞后（分支内容可缓存 12 小时）。
 *      仓库不再存这份清单后此源只对 ≤v1.1.5 有意义，新版本上会 404 并如实记进 attempts。
 *   4. 兜底：按 MAJOR.MINOR.PATCH 的常规递进探三个候选标签。**任意标签是按需取的**，
 *      刚推完 `@v<tag>/…` 立刻 200——但清单本身随 releases/ 一并下线，新版本同样会 404 记档。
 *   换句话说：新版本的检查与安装靠第 1 源 + 附件下载；2/3/4 是 ≤v1.1.5 的兼容与限流时的补位。
 *
 * 更正一条曾经的错误结论：早先我写「本机直连 api.github.com 一律 403、github.com 被重置」，
 * 并把原因归给 GFW。实际是当时仓库还是 **private**（未鉴权取 releases/latest 就是 404），
 * 加上匿名限流返回的 403 被误读成封锁。今天实测：API 200（X-RateLimit-Remaining 47/60）、
 * github.com 200、Release 附件 200（2.7s 直连 / 737ms 走代理），sha256 与本地构建一致。
 *
 * 信任链（三道，缺一不可）：
 *   1. 路径形状：tarball 必须落在 `releases/*.tgz`（相对约定形状）——index/条目里写别的 URL 不会被采信；
 *   2. sha256：与清单记的哈希逐字节比对（防截断/损坏/中间人换包）；
 *      清单 = 老路的 index.json，或 GitHub 附件的 `digest`（同一个字段名 `sha256`，来源不同）；
 *   3. 产物自证：解开 tarball 读 package/package.json，名字与版本必须与预期一致。
 * 说明：第 2 道不防「清单与产物一起被换」，那需要独立签名密钥；
 * 现在的定位是「防损坏与防单点替换」，写进 docs/API-CONTRACT.md §2.9 如实标注。
 */

import { Buffer } from 'node:buffer'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { readdir, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { DEFAULT_NPM_REGISTRIES, fileFromTarball } from './catalog-npm.js'
import { fetchViaGithubRoutes, summarizeRouteAttempts, timeoutSignal } from './github-routes.js'
import { changeResultOk, CHANGE_APPLICATIONS } from './http.js'

/** 固定仓库与通道地址：换仓库要改的是这里与 docs/RELEASING.md。 */
export const MARKET_REPO = 'Winnie-0721/dsh-plugin-market'
export const MARKET_PACKAGE = 'deepseek-harness-market'
export const CDN_BASE = `https://cdn.jsdelivr.net/gh/${MARKET_REPO}`
export const DATA_API = `https://data.jsdelivr.com/v1/packages/gh/${MARKET_REPO}`
export const GITHUB_RELEASE_API = `https://api.github.com/repos/${MARKET_REPO}/releases/latest`

/** 检查结果缓存 10 分钟：Data API 冷启动要 2s 级，点一次按钮不该每次都等它。 */
export const CHECK_CACHE_MS = 10 * 60 * 1000
export const METADATA_TIMEOUT_MS = 12_000
export const TARBALL_TIMEOUT_MS = 30_000

/**
 * 注：元数据与产物都**不传 `totalBudgetMs`**，于是它回落到本次调用的 `timeoutMs`
 * （多线路的默认口径，见 github-routes.js）。
 *
 * 这是刻意的，别"顺手加一个更大的预算"：`check()` 会依次问 3 个列表源、再探至多 3 个
 * 候选标签，也就是 `getJson` 最多被调 6 次；若每次给 20s，最坏情况是 6 × 20s = **120s**
 * 全挂在一次点击上（改装前的上界是 6 × 12s）。让预算等于单次超时，最坏耗时与改装前
 * **一模一样**——只是那 12s 现在被摊给几条线路，而不是全砸在第一条坏线路上。
 */

/** 下载目录：用户主目录下，重启后仍在——安装后 profile 记的是这个路径的 file: 依赖。 */
export function defaultDownloadDir() {
  return join(homedir(), '.dsh', 'plugin-market', 'downloads')
}

// ── 版本比较（MAJOR.MINOR.PATCH 及 X.Y.Z-(beta|rc|dev).N 预发布号） ──────────────

export const SELF_UPDATE_CHANNELS = Object.freeze(['stable', 'beta', 'dev'])

// 同一基础版本下：正式版 > rc > beta > dev（数值越大优先级越高）。
const PRERELEASE_RANK = { dev: 1, beta: 2, rc: 3 }

/**
 * 解析版本号；`v1.2.3` 与 `X.Y.Z-(beta|rc|dev).N`（如 `1.2.0-rc.1`）都接受。
 * 其它乱字符串（缺段、多段、`alpha`、build metadata 等）一律返回 null。
 */
export function parseVersion(value) {
  if (typeof value !== 'string') return null
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-(beta|rc|dev)\.(\d+))?$/.exec(value.trim())
  if (match === null) return null
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])]
  const preNum = match[5] === undefined ? null : Number(match[5])
  if (parts.some((part) => !Number.isSafeInteger(part))) return null
  if (preNum !== null && !Number.isSafeInteger(preNum)) return null
  return { major: parts[0], minor: parts[1], patch: parts[2], pre: match[4] ?? null, preNum }
}

/** 按当前已装版本推导默认通道：含 -beta/-rc → beta，含 -dev → dev，否则 stable。 */
export function inferSelfUpdateChannel(current) {
  if (typeof current !== 'string') return 'stable'
  if (/-(beta|rc)(?:\.|$)/i.test(current)) return 'beta'
  if (/-dev(?:\.|$)/i.test(current)) return 'dev'
  return 'stable'
}

/** 比较两个版本串：a>b 返回 1，相等 0，a<b 返回 -1；任一不可解析返回 null。 */
export function compareVersions(a, b) {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (left === null || right === null) return null
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1
  }
  if (left.pre === null && right.pre !== null) return 1
  if (left.pre !== null && right.pre === null) return -1
  if (left.pre !== null && right.pre !== null) {
    if (left.pre !== right.pre) return PRERELEASE_RANK[left.pre] > PRERELEASE_RANK[right.pre] ? 1 : -1
    if (left.preNum !== right.preNum) return left.preNum > right.preNum ? 1 : -1
  }
  return 0
}

/** 只在候选严格高于当前时才算「有更新」：相同或更低都不提示。
 *  任一版本不可解析时 `compareVersions` 返回 null——这里如实返回 null，**不折叠成 false**：
 *  折叠会让「无法比较」看起来像「已是最新」，调用方必须区分这两件事。 */
export function isNewer(candidate, current) {
  const compared = compareVersions(candidate, current)
  if (compared === null) return null
  return compared === 1
}

/** 从版本串列表里取最高的一个；全部不可解析时返回 null。 */
export function pickLatestVersion(candidates) {
  let best = null
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (parseVersion(candidate) === null) continue
    if (best === null || compareVersions(candidate, best) === 1) best = String(candidate).trim().replace(/^v/, '')
  }
  return best
}

// ── index.json 的读取与校验（持久/网络边界，按结构校验） ────────────────────

/** `releases/<name>.tgz`，别的形状一律不采信。 */
export function isReleaseTarballPath(value) {
  return typeof value === 'string' && /^releases\/[A-Za-z0-9._-]+\.tgz$/.test(value)
}

/** sha256 十六进制串。 */
export function isSha256Hex(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}

/**
 * 标签名是否可用：`v?` + 非空白字符，且**必须是合法 UTF-16**（不含孤立代理项）。
 * 孤立代理项（`\ud800`）能通过 `\S+`，却是 JSON 能携带的（外部 CDN 内容），
 * 之后 `encodeURIComponent` 会抛 URIError——那会从 check() 冒出去变成 500 internal，
 * 单源坏数据不该拖垮整次检查（其它失败路径都规规矩矩返回 { ok:false, reason }）。
 */
function isUsableTag(value) {
  if (typeof value !== 'string' || !/^v?\S+$/.test(value)) return false
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value)
}

/** 把一个 index.json 条目收敛成安装需要的字段；缺关键字段返回 null。 */
export function normalizeEntry(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const version = parseVersion(raw.version)
  if (version === null) return null
  const tarball = isReleaseTarballPath(raw.tarball) ? raw.tarball : null
  return {
    version: String(raw.version).trim().replace(/^v/, ''),
    tag: isUsableTag(raw.tag) ? raw.tag : `v${String(raw.version).trim().replace(/^v/, '')}`,
    versionCode: Number.isSafeInteger(raw.versionCode) ? raw.versionCode : null,
    build: typeof raw.build === 'string' ? raw.build : null,
    tarball,
    sha256: isSha256Hex(raw.sha256) ? raw.sha256 : null,
    bytes: Number.isSafeInteger(raw.bytes) && raw.bytes > 0 ? raw.bytes : null,
    releasedAt: typeof raw.releasedAt === 'string' ? raw.releasedAt : null
  }
}

/** 从当前版本推三个「常规递进方向」的候选版本：下一个补丁 / 下一个次版本 / 下一个主版本。 */
export function nextCandidates(current) {
  const parsed = parseVersion(current)
  if (parsed === null) return []
  return [
    `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`,
    `${parsed.major}.${parsed.minor + 1}.0`,
    `${parsed.major + 1}.0.0`
  ]
}

/**
 * 读一份 index.json：返回 `{ latest, versions }`，用不上的一律丢弃而不是猜。
 * 结构不认识时返回 null，让调用方把该源记为失败。
 */
export function readIndex(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const versions = []
  for (const item of Array.isArray(raw.versions) ? raw.versions : []) {
    const entry = normalizeEntry(item)
    if (entry !== null) versions.push(entry)
  }
  let latest = normalizeEntry(raw.latest)
  if (latest === null) {
    const best = pickLatestVersion(versions.map((entry) => entry.version))
    latest = best === null ? null : versions.find((entry) => entry.version === best) ?? null
  }
  if (latest === null && versions.length === 0) return null
  return { latest, versions }
}

/** 校验下载到的字节与 index.json 记的哈希、长度是否一致。 */
export function verifySha256Hex(bytes, expectedHex) {
  if (!isSha256Hex(expectedHex)) return { ok: false, reason: 'index.json 没有可用的 sha256，拒绝安装未校验的产物' }
  const actual = createHash('sha256').update(bytes).digest()
  const expected = Buffer.from(expectedHex, 'hex')
  if (actual.length !== expected.length) return { ok: false, reason: 'sha256 长度不符' }
  return timingSafeEqual(actual, expected) ? { ok: true } : { ok: false, reason: 'sha256 与 index.json 不符' }
}

/**
 * 产物自证：tarball 里的 package/package.json 必须声明预期的包名与版本。
 * 这一道挡住「哈希可信但内容根本不是本插件」的情况。
 */
export function readArtifactManifest(bytes) {
  let raw
  try {
    const file = fileFromTarball(bytes, 'package/package.json')
    if (file === null) return { ok: false, reason: 'tarball 里没有 package/package.json' }
    raw = JSON.parse(file.toString('utf8'))
  } catch (error) {
    return { ok: false, reason: `读取产物清单失败：${error?.message ?? error}` }
  }
  if (raw === null || typeof raw !== 'object') return { ok: false, reason: '产物清单不是 JSON 对象' }
  return { ok: true, name: typeof raw.name === 'string' ? raw.name : null, version: typeof raw.version === 'string' ? raw.version : null }
}

// ── IO ─────────────────────────────────────────────────────────────────────

function shortError(error) {
  if (error === null || error === undefined) return '未知错误'
  const message = typeof error.message === 'string' && error.message !== '' ? error.message : String(error)
  return message.length > 120 ? `${message.slice(0, 120)}…` : message
}

function classify(error, timeoutMs) {
  const code = typeof error?.code === 'string' ? error.code : ''
  const timedOut =
    error?.name === 'TimeoutError' ||
    error?.name === 'AbortError' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT'
  return timedOut ? `超时（${Math.round(timeoutMs / 1000)}s）` : `请求失败：${shortError(error)}`
}

async function getJson(fetchImpl, url, timeoutMs, service = null) {
  // 走了多线路：GitHub 的几条通道各自独立地挂（限流 / 连接超时 / 加速前缀下线），
  // 写死单条地址的实现迟早整条失效——本机实测 api.github.com 与 raw 都会时通时断。
  // service 为 null 表示这条地址没有镜像（jsDelivr Data API 就是），保持直连单跳。
  if (service !== null) {
    const routed = await fetchViaGithubRoutes(service, url, {
      fetchImpl,
      accept: 'json',
      timeoutMs,
      headers: { accept: 'application/json' }
    })
    if (routed.ok !== true) {
      return { ok: false, reason: summarizeRouteAttempts(routed.attempts) || '所有线路都失败', attempts: routed.attempts }
    }
    return { ok: true, raw: routed.value, via: routed.viaLabel, attempts: routed.attempts }
  }
  let response
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      credentials: 'omit',
      headers: { accept: 'application/json' },
      signal: timeoutSignal(timeoutMs)
    })
  } catch (error) {
    return { ok: false, reason: classify(error, timeoutMs) }
  }
  if (response === null || typeof response !== 'object' || typeof response.ok !== 'boolean') {
    return { ok: false, reason: '响应无法识别' }
  }
  if (response.ok !== true) return { ok: false, reason: `HTTP ${response.status}` }
  try {
    return { ok: true, raw: JSON.parse(await response.text()) }
  } catch (error) {
    return { ok: false, reason: `不是合法 JSON：${shortError(error)}` }
  }
}

function prereleaseVersionCode(parsed) {
  return parsed.major * 10000 + parsed.minor * 100 + parsed.patch
}

function normalizeNpmVersionEntry(rawVersion) {
  const version = parseVersion(typeof rawVersion === 'string' ? rawVersion : '')
  if (version === null) return null
  const raw = typeof rawVersion === 'string' ? rawVersion.trim().replace(/^v/, '') : ''
  const entry = normalizeEntry({
    version: raw,
    tag: `v${raw}`,
    versionCode: prereleaseVersionCode(version),
    build: null,
    tarball: null,
    sha256: null,
    bytes: null,
    releasedAt: null
  })
  return entry === null ? null : { version: raw, tag: `v${raw}`, entry }
}

/** 从 npm registry 查指定 dist-tag（latest / beta / dev）的版本号。 */
function makeNpmDistTagSource(tagName, sourceId, label) {
  return {
    id: sourceId,
    label,
    isNpm: true,
    async read(fetchImpl) {
      const reasons = []
      for (const base of DEFAULT_NPM_REGISTRIES) {
        const root = String(base).replace(/\/+$/, '')
        // 优先读 dist-tags 专用端点；部分镜像未开放时退回 /latest 或 packument 的 dist-tags。
        const tagEndpoints = tagName === 'latest'
          ? [`${root}/${MARKET_PACKAGE}/latest`]
          : [`${root}/-/package/${MARKET_PACKAGE}/dist-tags`, `${root}/${MARKET_PACKAGE}`]
        let resolved = null
        for (const url of tagEndpoints) {
          const res = await getJson(fetchImpl, url, METADATA_TIMEOUT_MS, null)
          if (res.ok !== true) {
            reasons.push(`${base}：${res.reason}`)
            continue
          }
          const body = res.raw ?? {}
          const candidate = tagName === 'latest' ? body.version : (body[tagName] ?? body['dist-tags']?.[tagName])
          if (typeof candidate === 'string' && candidate.trim() !== '') {
            const normalized = normalizeNpmVersionEntry(candidate)
            if (normalized !== null) { resolved = normalized; break }
            reasons.push(`${base}：dist-tag ${tagName} 的版本「${candidate}」不可解析`)
            continue
          }
          reasons.push(`${base}：没有 dist-tag ${tagName}`)
        }
        if (resolved !== null) {
          return { ok: true, version: resolved.version, tag: resolved.tag, entry: resolved.entry, entryFromTag: false }
        }
      }
      return { ok: false, reason: reasons.length > 0 ? reasons.join('；') : `npm registry 没有可用的 ${tagName} 标签` }
    }
  }
}

/**
 * 按通道构建源列表（导出供测试与调用方核对源顺序）。
 * - stable：npm dist-tag latest 权威 + 现有 GitHub/jsDelivr 回退源；
 * - beta：npm dist-tag beta 优先，npm 无 beta 更新时再走 GitHub/jsDelivr 回退源；
 * - dev：只查 npm dist-tag dev，不瞎装 GitHub 任意分支。
 */
export function buildSources(options = {}) {
  const channel = typeof options === 'string' ? options : options?.channel
  if (channel === 'dev') {
    return [makeNpmDistTagSource('dev', 'npm-dev', 'npm registry（dist-tag dev）')]
  }
  if (channel === 'beta') {
    return [
      makeNpmDistTagSource('beta', 'npm-beta', 'npm registry（dist-tag beta）'),
      ...buildStableFallbackSources()
    ]
  }
  return buildStableFallbackSources()
}

function buildStableFallbackSources() {
  return [
    {
      // N5.1：自更新走官方 updateBundle，它从 npm registry 取包；版本检测也必须以
      // npm 公开版本为准。GitHub Release 与 jsDelivr 只是构建产物通道，npm 暂存发布
      // 需人工批准，两者存在时间差——拿 GitHub tag 当「最新版」会在 npm 还没公开时
      // 亮出更新按钮，点了必然失败。npm 源成功时它是权威答案，不再被更高 tag 覆盖。
      id: 'npm-registry',
      label: 'npm registry（公开版本）',
      isNpm: true,
      async read(fetchImpl) {
        const reasons = []
        for (const base of DEFAULT_NPM_REGISTRIES) {
          const url = `${String(base).replace(/\/+$/, '')}/${MARKET_PACKAGE}/latest`
          const res = await getJson(fetchImpl, url, METADATA_TIMEOUT_MS, null)
          if (res.ok !== true) {
            reasons.push(`${base}：${res.reason}`)
            continue
          }
          const rawVersion = typeof res.raw?.version === 'string' ? res.raw.version.trim().replace(/^v/, '') : ''
          if (parseVersion(rawVersion) === null) {
            reasons.push(`${base}：version 不是可解析的版本号`)
            continue
          }
          const version = parseVersion(rawVersion)
          const entry = normalizeEntry({
            version: rawVersion,
            tag: `v${rawVersion}`,
            versionCode: prereleaseVersionCode(version),
            build: null,
            tarball: null,
            sha256: null,
            bytes: null,
            releasedAt: null
          })
          if (entry !== null) return { ok: true, version: rawVersion, tag: `v${rawVersion}`, entry, entryFromTag: false }
          reasons.push(`${base}：条目字段不可用`)
        }
        return { ok: false, reason: reasons.length > 0 ? reasons.join('；') : 'npm registry 不可达' }
      }
    },
    {
      id: 'github-release',
      label: 'GitHub Releases API',
      async read(fetchImpl) {
        const res = await getJson(fetchImpl, GITHUB_RELEASE_API, METADATA_TIMEOUT_MS, 'api')
        if (res.ok !== true) return res
        const tag = typeof res.raw?.tag_name === 'string' ? res.raw.tag_name : ''
        const version = parseVersion(tag)
        if (version === null) return { ok: false, reason: 'Release 的 tag_name 不是可解析的版本号' }
        const versionText = tag.trim().replace(/^v/, '')
        // releases/ 目录已从仓库移除：新版本没有 index.json 可查，条目直接由附件元数据组装——
        // digest 是 GitHub 对上传字节算的 sha256、size 是字节数，信任链第 2 道照样有据可依。
        const assets = Array.isArray(res.raw?.assets) ? res.raw.assets : []
        const asset = assets.find((item) => typeof item?.name === 'string' && item.name === `${MARKET_PACKAGE}-${versionText}.tgz`)
        const digest = typeof asset?.digest === 'string' && asset.digest.startsWith('sha256:')
          ? asset.digest.slice('sha256:'.length).toLowerCase()
          : ''
        if (asset !== undefined && isSha256Hex(digest)) {
          const entry = normalizeEntry({
            version: versionText,
            tag,
            versionCode: version.major * 10000 + version.minor * 100 + version.patch,
            build: null, // 提交数.短哈希只有打包机知道；客户端不消费 build，缺了就不显示
            tarball: `releases/${MARKET_PACKAGE}-${versionText}.tgz`,
            sha256: digest,
            bytes: Number.isSafeInteger(asset.size) && asset.size > 0 ? asset.size : null,
            releasedAt: typeof res.raw.published_at === 'string' ? res.raw.published_at : null
          })
          if (entry !== null) return { ok: true, version: versionText, tag, entry, entryFromTag: false }
        }
        // 附件缺 digest：退回老路（该标签的 releases/index.json）——v1.1.5 及更早的标签仍带这份清单。
        return { ok: true, version: versionText, tag, entryFromTag: true }
      }
    },
    {
      id: 'jsdelivr-tags',
      label: `jsDelivr Data API（${MARKET_REPO} 标签列表）`,
      async read(fetchImpl) {
        const res = await getJson(fetchImpl, DATA_API, METADATA_TIMEOUT_MS)
        if (res.ok !== true) return res
        const versions = (Array.isArray(res.raw?.versions) ? res.raw.versions : [])
          .map((item) => item?.version)
          .filter((value) => typeof value === 'string')
        const latest = pickLatestVersion(versions)
        if (latest === null) return { ok: false, reason: '标签列表里没有可解析的 MAJOR.MINOR.PATCH 版本' }
        return { ok: true, version: latest, tag: `v${latest}`, entryFromTag: true }
      }
    },
    {
      id: 'jsdelivr-index',
      label: `jsDelivr CDN（main 分支 releases/index.json）`,
      async read(fetchImpl) {
        const res = await getJson(fetchImpl, `${CDN_BASE}@main/releases/index.json`, METADATA_TIMEOUT_MS, 'cdn')
        if (res.ok !== true) return res
        const index = readIndex(res.raw)
        if (index === null || index.latest === null) return { ok: false, reason: 'index.json 里没有可用版本' }
        // 分支引用在 CDN 上是缓存 12 小时的：这条路的版本号会滞后，所以排在标签列表之后。
        return { ok: true, version: index.latest.version, tag: index.latest.tag, entry: index.latest, entryFromTag: false }
      }
    }
  ]
}

/**
 * 建一个市场自更新器。
 *
 * @param options.fetchImpl - 注入用的 fetch（测试传假实现）。
 * @param options.installBundle - 宿主 pluginManager.installBundle，缺失时更新不可用。
 * @param options.downloadDir - tarball 落盘目录，默认 ~/.dsh/plugin-market/downloads。
 * @param options.logger - 诊断输出，默认 console。
 */
export function createSelfUpdater(options = {}) {
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch
  // 宿主服务可能比插件 apply 晚注册：优先用 getter，每次调用时再读一次。
  const managerOf = typeof options.managerOf === 'function' ? options.managerOf : () => options.manager ?? null
  const downloadDir = typeof options.downloadDir === 'string' && options.downloadDir !== '' ? options.downloadDir : defaultDownloadDir()
  const logger = options.logger ?? console
  const cacheMs = Number.isFinite(options.cacheMs) ? options.cacheMs : CHECK_CACHE_MS
  // 按 `${channel}:${current}` 分键缓存：不同通道/当前版本互不串结果。
  const caches = new Map()

  /** 该标签下这一版的条目：标签内容不可变，所以取回后可以放心缓存。 */
  async function entryForTag(fetchImplTag, tag, expectedVersion, fallback) {
    const res = await getJson(fetchImplTag, `${CDN_BASE}@${encodeURIComponent(tag)}/releases/index.json`, METADATA_TIMEOUT_MS, 'cdn')
    if (res.ok === true) {
      const index = readIndex(res.raw)
      if (index !== null) {
        const hit = (index.versions ?? []).find((entry) => entry.version === expectedVersion) ?? null
        if (hit !== null) return { ok: true, entry: hit }
        if (index.latest !== null && index.latest.version === expectedVersion) return { ok: true, entry: index.latest }
      }
    }
    // 老标签（v1.0.x）还没有 releases/ 目录：退回 main 分支那份条目，至少能装。
    if (fallback !== undefined && fallback !== null) return { ok: true, entry: fallback }
    return { ok: false, reason: res.ok === true ? `标签 ${tag} 的 index.json 里没有 ${expectedVersion}` : `标签 ${tag}：${res.reason}` }
  }

  async function check(checkOptions = {}) {
    const force = checkOptions.force === true
    // 当前版本：调用方没给就用创建时注入的（宿主侧是 package.json 里的版本）。
    const current = typeof checkOptions.current === 'string'
      ? checkOptions.current
      : typeof options.current === 'string' ? options.current : null
    const requestedChannel = checkOptions.channel
      ?? (options.channel !== undefined ? options.channel : undefined)
    if (requestedChannel !== undefined && requestedChannel !== null && !SELF_UPDATE_CHANNELS.includes(requestedChannel)) {
      return {
        ok: false,
        code: 'self-update-unavailable',
        message: `未知更新通道「${String(requestedChannel)}」（只能是 stable / beta / dev）。`,
        attempts: []
      }
    }
    // 未显式指定 channel 时保持历史 stable 行为（不自动把 beta 版用户切到 beta 源，除非显式传入）。
    const channel = requestedChannel ?? 'stable'
    const now = Date.now()
    const cacheKey = `${channel}:${current ?? ''}`
    const cached = caches.get(cacheKey) ?? null
    if (!force && cached !== null && now - cached.at < cacheMs) return cached.value
    const remember = (value) => { caches.set(cacheKey, { at: now, value }); return value }
    if (typeof fetchImpl !== 'function') {
      return { ok: false, code: 'self-update-unavailable', message: '当前运行环境没有 fetch。', attempts: [] }
    }
    if (current !== null && parseVersion(current) === null) {
      return {
        ok: false,
        code: 'self-update-unavailable',
        message: `本机版本「${current}」不可解析，无法与本通道比较。`,
        hint: '支持 1.2.3 或 1.2.3-beta.1 / 1.2.3-rc.1 / 1.2.3-dev.1 形式；也可在终端手动升级。',
        attempts: []
      }
    }

    // 逐个源「完整地」试：源给出候选版本 **并且** 拿得到那一版的清单，才算这个源成功。
    // 早退出条件是「已经有一个明确高于当前版本的答案」——那种情况下不用再问别的源；
    // 而「没有更新」必须问完全部源，因为某个源可能只是慢了一拍（实测：刚发完版，
    // jsDelivr 的标签列表要过一阵才索引到新标签，而 @main 那份清单已经是新的）。
    const attempts = []
    const candidates = []
    // 有的源**知道**存在某个更高的版本，却拿不到那一版的清单（附件缺 digest → 回落到
    // 该标签的 releases/index.json，而 v1.1.6 起仓库里已没有这份清单）。
    // 这种「知道有新版但验不了」必须让整次检查失败，绝不能让更旧的候选把它盖成「已是最新」。
    // 用 Set 去重：多个源可能报同一个版本（实测 message 里出现过「1.1.6、1.1.6」）。
    const unverified = new Set()
    let npmAuthoritative = false
    for (const source of buildSources({ channel })) {
      const res = await source.read(fetchImpl)
      if (res.ok !== true) {
        attempts.push({ id: source.id, label: source.label, ok: false, reason: res.reason })
        continue
      }
      const resolved = res.entry !== undefined && res.entry !== null
        ? { ok: true, entry: res.entry }
        : await entryForTag(fetchImpl, res.tag, res.version, null)
      if (resolved.ok !== true) {
        attempts.push({ id: `${source.id}:index`, label: `${source.label} → ${res.tag} 的 releases/index.json`, ok: false, reason: resolved.reason })
        if (typeof res.version === 'string' && res.version !== '') unverified.add(res.version)
        continue
      }
      attempts.push({ id: source.id, label: source.label, ok: true, reason: `v${resolved.entry.version}` })
      candidates.push({ source, entry: resolved.entry })
      // stable 通道：npm 公开版本是权威源，即使不比当前新也绝不再问 GitHub/镜像。
      if (source.id === 'npm-registry') {
        npmAuthoritative = true
        break
      }
      if (source.id === 'npm-beta') {
        // beta 通道：npm beta 有更新时以它为准；npm beta 无更新时继续回退 GitHub/标签源。
        if (current === null || isNewer(resolved.entry.version, current) === true) {
          npmAuthoritative = true
          break
        }
        continue
      }
      if (current !== null && isNewer(resolved.entry.version, current) === true) break
    }
    if (channel === 'dev' && candidates.length === 0) {
      // dev 只认 npm dist-tag dev：没有该标签时如实报「无更新」，不猜装 GitHub 分支。
      return remember({
        ok: true,
        current,
        latest: current,
        latestTag: current === null ? null : `v${current}`,
        versionCode: null,
        build: null,
        releasedAt: null,
        updateAvailable: false,
        installable: false,
        channel: 'npm-dev',
        releaseChannel: 'dev',
        url: null,
        tarball: null,
        sha256: null,
        bytes: null,
        reason: 'npm-dev-tag-unavailable',
        message: 'npm 上没有可用的 dev 标签（或 npm registry 不可达），dev 通道当前无更新。',
        attempts,
        checkedAt: new Date(now).toISOString()
      })
    }

    if (candidates.length === 0) {
      // 列表源全都不可用；下面仍会试标签探测（≤v1.1.5 的标签仍带清单，任意标签是按需取的），
      // 所以这里只记日志，是否算失败由 best 决定。
      logger.warn?.(`[${MARKET_PACKAGE}] 三个列表源都没给出可用清单：${attempts.map((attempt) => `${attempt.label}：${attempt.reason}`).join('；')}`)
    }

    // 取「能拿到清单的最高版本」：不同源的缓存新鲜度不一致，取最高的那个才不会漏掉更新。
    let best = null
    for (const candidate of candidates) {
      if (best === null || compareVersions(candidate.entry.version, best.entry.version) === 1) best = candidate
    }

    // 两个列表源都会滞后（实测：Data API 的版本列表一小时后仍只有旧版本；@main 的清单被 CDN
    // 缓存 12 小时），而**任意标签是按需取的**——刚推完标签 `@v<tag>/…` 立刻就是 200。
    // 所以列表都说「没有更高版本」时，按常规递进方向探三个候选标签：命中即确实有新版本，
    // 而且那一版的清单就在同一个标签里。有界（最多 3 次）、确定性，不是盲目猜版本。
    // 如实标注：releases/ 目录下线后（v1.1.6 起）新版本的标签里没有清单，探测只会 404 并记档；
    // 它继续为 ≤v1.1.5 的标签、以及「第 1 源被限流但标签带清单」的情况补位。
    if (!npmAuthoritative && (best === null || current === null || isNewer(best.entry.version, current) !== true)) {
      for (const candidateVersion of current === null ? [] : nextCandidates(current)) {
        if (best !== null && isNewer(candidateVersion, best.entry.version) !== true) continue
        const probe = await entryForTag(fetchImpl, `v${candidateVersion}`, candidateVersion, null)
        if (probe.ok !== true) {
          attempts.push({ id: 'tag-probe', label: `标签 v${candidateVersion} 的 releases/index.json`, ok: false, reason: probe.reason })
          continue
        }
        attempts.push({ id: 'tag-probe', label: `标签 v${candidateVersion} 的 releases/index.json`, ok: true, reason: `v${candidateVersion}` })
        candidates.push({ source: { id: 'tag-probe', label: `标签探测（v${candidateVersion}）` }, entry: probe.entry })
        best = { source: { id: 'tag-probe' }, entry: probe.entry }
        break
      }
    }

    // 有的源**知道**存在更高的版本却验不了（附件缺 digest → 回落到已下线的 releases/index.json）。
    // 这时哪怕手里有更旧的候选，也绝不能报「已是最新」——那是把「查不到」谎称成「没有」。
    // 如实报通道不可用，并说清是哪个版本验不了。
    const unverifiableNewer = [...unverified].filter((version) => current === null || isNewer(version, current) === true)
    if (unverifiableNewer.length > 0 && (best === null || isNewer(best.entry.version, current) !== true)) {
      const detail = attempts.map((attempt) => `${attempt.label}：${attempt.reason}`).join('；')
      const value = {
        ok: false,
        code: 'self-update-unavailable',
        message: `更新通道报告了更新的版本（${unverifiableNewer.join('、')}），但那一版的发布产物无法校验，不谎称已是最新。`,
        hint: `稍后重试；也可在终端用 dsh plugin add <Release 附件地址> 手动升级。已试过：${detail === '' ? '没有可用源' : detail}`,
        attempts
      }
      return remember(value)
    }

    if (best === null) {
      const detail = attempts.map((attempt) => `${attempt.label}：${attempt.reason}`).join('；')
      logger.warn?.(`[${MARKET_PACKAGE}] 自更新检查失败：${detail === '' ? '没有可用源' : detail}`)
      const value = {
        ok: false,
        code: 'self-update-unavailable',
        message: '更新源与标签探测都没能给出可用的版本清单。',
        hint: '这台机器可能访问不了 jsDelivr 与 GitHub；可在终端用 dsh plugin add 手动升级。',
        attempts
      }
      return remember(value)
    }

    const entry = best.entry
    const updateAvailable = current === null ? true : isNewer(entry.version, current) === true
    const url = entry.tarball === null ? null : `${CDN_BASE}@${encodeURIComponent(entry.tag)}/${entry.tarball}`
    const value = {
      ok: true,
      current,
      latest: entry.version,
      latestTag: entry.tag,
      versionCode: entry.versionCode,
      build: entry.build,
      releasedAt: entry.releasedAt,
      updateAvailable,
      // N5.2：走 npm registry 的 updateBundle 时不需要 GitHub tgz 与 sha256——
      // 完整性由 pnpm 的 npm SRI 与 lockfile 保证。旧的 CDN 通道仍要求两者齐全。
      installable: updateAvailable && (best.source.isNpm === true || best.source.id === 'npm-registry' || (url !== null && entry.sha256 !== null)),
      channel: best.source.id,
      releaseChannel: channel,
      url,
      // 相对路径一并交出去：下载时要在标签地址之外再试 main 分支的同一路径。
      tarball: entry.tarball,
      sha256: entry.sha256,
      bytes: entry.bytes,
      attempts,
      checkedAt: new Date(now).toISOString()
    }
    return remember(value)
  }

  /**
   * 把官方 updateBundle 的 `{ from, to, step, result, restore }` 收敛成自更新结果。
   *
   * N5.3：失败但回装成功绝不能当成成功——application 保持 failed、updated=false、
   * restored=true；回装也失败时另设 restoreFailed。成功时只有宿主明说
   * restart-required 才要求重启，不再无条件硬编码 requiresRestart:true。
   */
  function shapeUpdateOutcome(outcome) {
    const outer = outcome !== null && typeof outcome === 'object' ? outcome : {}
    const result = outer.result !== null && typeof outer.result === 'object' ? outer.result : outer
    const restore = outer.restore !== null && typeof outer.restore === 'object' ? outer.restore : null
    const failed = result !== null && typeof result === 'object'
      && (result.application === 'failed' || result.application === 'cancelled' || result.error !== undefined)
    // 失败但没有回装（restore 缺席）：原样投影，保留 application（cancelled 要能被客户端
    // 渲染成「已取消」，不能被改写成 failed）；只有「失败 + 回装」才走下面的回滚语义。
    if (!failed || restore === null) {
      const shape = result !== null && typeof result === 'object' ? { ...result } : {}
      if (shape.stage === undefined && typeof outer.step === 'string') shape.stage = outer.step
      if (shape.target === undefined) shape.target = typeof outer.to === 'string' ? outer.to : (typeof outer.from === 'string' ? outer.from : undefined)
      if (!failed) shape.updated = shape.application === 'applied' || shape.application === 'restart-required'
      return shape
    }
    const restoreOk = restore !== null && (restore.application === 'applied' || restore.application === 'restart-required')
    const shape = {
      application: 'failed',
      changed: restoreOk || result.changed === true,
      stage: typeof result.stage === 'string' ? result.stage : (typeof outer.step === 'string' ? outer.step : 'install'),
      target: result.target ?? outer.to ?? MARKET_PACKAGE,
      updated: false,
      restored: restoreOk,
      ...(restore !== null ? { restoreApplication: typeof restore.application === 'string' ? restore.application : 'failed' } : {}),
      ...(restore !== null && !restoreOk ? { restoreFailed: true } : {}),
      error: result.error ?? { code: 'operation-error', diagnostic: '更新未生效，已执行回装' },
      ...(Array.isArray(result.pendingBuilds) ? { pendingBuilds: result.pendingBuilds } : {})
    }
    return shape
  }

  async function apply(applyOptions = {}) {
    const options = applyOptions ?? {}
    const status = await check({ force: true, ...(options.channel !== undefined ? { channel: options.channel } : {}) })
    if (status.ok !== true) return status
    if (status.updateAvailable !== true) {
      return { ok: true, application: 'up-to-date', current: status.current, latest: status.latest }
    }
    // N5.2：主路径走官方 updateBundle 从 npm 安装，完整性由 pnpm 的 npm SRI 与
    // lockfile 保证；不再要求 GitHub Release 的 tgz 附件与 sha256（那只属于旧下载通道）。
    let manager
    try {
      manager = managerOf()
    } catch (error) {
      return {
        ok: false,
        code: 'manager-unavailable',
        message: `读取插件管理服务失败：${shortError(error)}`,
        hint: '当前进程可能拿不到 pluginManager；用终端 dsh plugin 升级，或重启 DSH 后重试。'
      }
    }
    if (manager === null || typeof manager.updateBundle !== 'function') {
      // N5.2：engines.dsh >=0.4.0-0 的宿主都有 updateBundle；没有它就是宿主过旧，
      // 不再退回有缺陷的本地 tgz 安装路径。
      return {
        ok: false,
        code: 'manager-unavailable',
        message: '当前 DSH 版本过旧：pluginManager 没有 updateBundle，市场无法自更新。',
        hint: '先升级 DSH，或在终端执行 dsh plugin add deepseek-harness-market@<版本>。'
      }
    }
    const requestId = typeof options.requestId === 'string' && options.requestId !== ''
      ? options.requestId
      : randomUUID()
    const updateOptions = { requestId }
    if (Array.isArray(options.approvedBuilds) && options.approvedBuilds.length > 0) {
      updateOptions.approvedBuilds = options.approvedBuilds.filter((item) => typeof item === 'string' && item !== '')
    }
    let result
    try {
      result = shapeUpdateOutcome(await manager.updateBundle(MARKET_PACKAGE, status.latest, updateOptions))
    } catch (error) {
      return { ok: false, code: 'install-failed', message: `宿主安装失败：${shortError(error)}` }
    }
    const value = result !== null && typeof result === 'object' ? result : {}
    const failure = value.error ?? null
    const pending = Array.isArray(value.pendingBuilds)
      ? value.pendingBuilds.filter((item) => typeof item === 'string' && item !== '')
      : []
    const confirmed = typeof value.application === 'string' || failure !== null
    const application = typeof value.application === 'string' ? value.application : 'failed'
    // 回装成功时 application 已是 failed：changeResultOk 会算 false（hasError 或不在
    // APPLIED_APPLICATIONS）；但 pendingBuilds 非空时放行，让客户端弹批准条。
    const ok = changeResultOk({
      application,
      hasError: failure !== null,
      pendingCount: pending.length,
      confirmed
    })
    const updated = ok === true && pending.length === 0 && value.updated !== false && value.restored !== true
    // 更新成功后清理历史 tarball（只删本包 release 产物与残留 .part，别的东西不动）。
    if (updated) {
      try {
        const names = await readdir(downloadDir)
        for (const name of names) {
          const stale = name.endsWith('.part') || (name.startsWith(`${MARKET_PACKAGE}-`) && name.endsWith('.tgz'))
          if (!stale) continue
          try { await unlink(join(downloadDir, name)) } catch { /* 删不掉只是占一点磁盘；下次再清 */ }
        }
      } catch { /* 目录不存在或无权限：不影响本次成功结论 */ }
    }
    return {
      ok,
      application,
      from: status.current,
      to: status.latest,
      // 只有宿主明说 restart-required 才要求重启；applied（热生效）不再谎称需要重启。
      requiresRestart: ok === true && application === 'restart-required',
      updated,
      restored: value.restored === true,
      ...(value.restoreFailed === true ? { restoreFailed: true } : {}),
      ...(typeof value.restoreApplication === 'string' ? { restoreApplication: value.restoreApplication } : {}),
      tarball: null,
      bytes: null,
      error: failure === null
        ? (ok === false && !CHANGE_APPLICATIONS.has(application)
          ? {
            code: 'install-failed',
            message: `宿主回了一个市场看不懂的结果（application=${JSON.stringify(application)}），不能当成成功。`,
            diagnostic: 'self-update apply'
          }
          : null)
        : {
          code: typeof failure.code === 'string' ? failure.code : 'install-failed',
          message: typeof failure.message === 'string' ? failure.message : '',
          ...(typeof failure.diagnostic === 'string' && failure.diagnostic !== ''
            ? { diagnostic: failure.diagnostic }
            : {})
        },
      pendingBuilds: pending,
      ...(failure !== null && typeof failure.code === 'string' ? { code: failure.code } : {}),
      warnings: Array.isArray(value.warnings) ? value.warnings.filter((item) => typeof item === 'string') : []
    }
  }
  /** 只给测试与诊断用：丢掉 10 分钟缓存。 */
  function reset() {
    caches.clear()
  }

  return { check, apply, reset }
}
