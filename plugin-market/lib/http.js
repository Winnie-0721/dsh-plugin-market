/**
 * host 半共用的 HTTP 小工具。
 *
 * 七个端点共享同一套响应约定（状态码、Content-Type、Cache-Control、错误码 → 中文文案）。
 * 集中在这里，是为了避免每个 handler 各写一份、然后慢慢漂移。
 * 这里只做传输层判断，不吞业务错误：任何失败都由调用方决定用哪个错误码。
 */

import { Buffer } from 'node:buffer'
import { redact } from './redact.js'

/** 契约 §1：请求体上限 64 KiB。 */
export const MAX_BODY_BYTES = 64 * 1024

export const JSON_CONTENT_TYPE = 'application/json; charset=utf-8'

/** 允许写操作的 Sec-Fetch-Site 取值；其余（cross-site / same-site / none）一律拒绝。 */
export const SAME_ORIGIN_FETCH_SITES = new Set(['same-origin'])

/**
 * 官方桌面壳（Electron）的页面 origin。桌面端把 GUI 跑在自定义协议 `dsh-app://app` 下，
 * 所有 API 请求由主进程转发给本地宿主；那一步会**主动剥掉 Origin / Sec-Fetch-Site / Cookie / Host**
 * 再补上宿主的 cookie（见 `dsh-desktop-host` 的 `forwardWebRequest`）。
 * 因此在桌面端，"两个头都不存在"是**正常**请求的形状，不能当成跨站。
 */
export const DESKTOP_SHELL_ORIGINS = new Set(['dsh-app://app', 'dsh-app://shell'])

/** 请求是否来自本机回环地址（桌面壳的转发、本地脚本、curl 都满足）。 */
export function isLoopbackRequest(req) {
  const address = req?.socket?.remoteAddress
  if (typeof address !== 'string' || address === '') return false
  const normalized = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address
  return normalized === '::1' || normalized === '::ffff:1' || normalized.startsWith('127.')
}

/**
 * 错误码 → 默认中文文案。每条都回答「发生了什么 / 为什么 / 现在怎么办」。
 * 端点需要更精确的说法时用 sendError 的 overrides 覆盖，而不是另起一套措辞。
 */
export const ERROR_TEXT = {
  'bad-request': {
    message: '请求参数不对。',
    hint: '按响应里的说明改好参数再试一次。'
  },
  'cross-origin': {
    message: '这个请求不是从本机页面发出的。',
    hint: '在市场界面里操作；用脚本时带上 Origin，或 Sec-Fetch-Site: same-origin。'
  },
  'owner-required': {
    message: '这个接口只有 DSH 所有者（owner）才能访问。',
    hint: '请用 DSH 所有者账号登录后再操作；非所有者（访客 / liveshare 成员等）只能浏览已开放的内容。'
  },
  'method-not-allowed': {
    message: '这个地址不支持这种请求方式。',
    hint: '按响应 Allow 头里允许的方法重试。'
  },
  'not-found': {
    message: '没有这个接口。',
    hint: '可用接口见响应里的说明。'
  },
  'catalog-unavailable': {
    message: '插件目录取不到数据。',
    hint: '检查网络或 DSHM_REGISTRY_URL，然后点「刷新目录」重试。'
  },
  'catalog-timeout': {
    message: '插件目录源没有按时响应。',
    hint: '网络可能不通；稍后点「刷新目录」重试，上次的目录结果仍会展示。'
  },
  'manager-unavailable': {
    message: '宿主没有提供插件管理服务。',
    hint: '现在只能浏览和搜索；安装、卸载、开关请在终端用 dsh plugin 完成。'
  },
  'not-in-catalog': {
    message: '这个插件不在目录里，已拒绝安装。',
    hint: '市场只允许安装目录内的插件；先刷新目录再试。'
  },
  'install-failed': {
    message: '安装调用失败。',
    hint: '看宿主日志里的 deepseek-harness-market 记录，确认网络与 pnpm 可用后重试。'
  },
  'remove-failed': {
    message: '卸载调用失败。',
    hint: '看宿主日志里的 deepseek-harness-market 记录，然后重试。'
  },
  'toggle-failed': {
    message: '开关调用失败。',
    hint: '看宿主日志里的 deepseek-harness-market 记录，然后重试。'
  },
  'not-allowed': {
    message: '这个操作被宿主拒绝。',
    hint: '这类条目由宿主基础设施管理，请在终端里操作。'
  },
  'restart-failed': {
    message: '没能启动重启助手。',
    hint: '看宿主日志里 deepseek-harness-market 的记录，然后手动重启 DSH。'
  },
  // 桌面壳（或其它监管进程）管理的宿主：一键重启**必然失败**，所以如实拒绝而不是先退出再赌。
  // 这条码是给用户看的结论（「这个环境里不能用一键重启」），不是错误堆栈。
  'restart-unsupported': {
    message: '这个环境里不能用一键重启。',
    hint: '当前宿主由桌面壳这类监管进程启动，它自己持有单实例锁——从市场拉起的替代进程会被锁挡下并静默退出，'
      + '结果是应用整个关掉且不会自己回来。请用监管它的那个入口重启：桌面版关掉窗口再打开应用即可。'
  },
  internal: {
    message: '插件市场内部出错了。',
    hint: '看宿主日志里的 deepseek-harness-market 记录，然后重试。'
  }
}

/** 取请求头；Node 会把名字转小写，数组值取第一个。 */
export function headerOf(req, name) {
  const value = req?.headers?.[name]
  if (Array.isArray(value)) return value[0]
  return typeof value === 'string' ? value : undefined
}

export function normalizePath(pathname) {
  const value = typeof pathname === 'string' && pathname !== '' ? pathname : '/'
  if (value === '/') return '/'
  const trimmed = value.replace(/\/+$/, '')
  return trimmed === '' ? '/' : trimmed
}

/** 按契约 §1 写 JSON：固定 Content-Type 与 no-store，并自己算 Content-Length。 */
export function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': JSON_CONTENT_TYPE,
    'cache-control': 'no-store',
    'content-length': String(Buffer.byteLength(body)),
    ...extraHeaders
  })
  res.end(body)
}

/**
 * 统一的失败响应：`{ ok:false, error:{ code, message, hint, diagnostic? } }`。
 * code 必须在契约 §1 的清单里；message/hint 允许端点覆盖。
 *
 * `diagnostic` 是契约 §2.8 的字段（按顺序列出每个源各自的失败原因），客户端会用它对
 * EPERM/EACCES/EBUSY 做「文件被占用」的可操作提示——早先这里只透传 message/hint，
 * 传进来的 diagnostic 被静默丢掉，那段文案永远拿不到证据。
 */
export function sendError(res, status, code, overrides = {}) {
  const fallback = ERROR_TEXT[code] ?? { message: code, hint: undefined }
  const rawMessage = typeof overrides.message === 'string' && overrides.message !== '' ? overrides.message : fallback.message
  const rawHint = typeof overrides.hint === 'string' && overrides.hint !== '' ? overrides.hint : fallback.hint
  // P0-2：出 HTTP 前统一脱敏（本机用户目录、URL 凭据、token 前缀、控制字符）。
  // 注意：只对 message/hint 做单行化；diagnostic 也走 redact（限长放宽到 4000，保留可读诊断尾部）。
  const message = redact(rawMessage, { maxChars: 2000 })
  const hint = typeof rawHint === 'string' ? redact(rawHint, { maxChars: 1000 }) : rawHint
  const error = { code, message }
  if (typeof hint === 'string' && hint !== '') error.hint = hint
  if (typeof overrides.diagnostic === 'string' && overrides.diagnostic !== '') {
    error.diagnostic = redact(overrides.diagnostic, { maxChars: 4000 })
  }
  sendJson(res, status, { ok: false, error }, overrides.headers ?? {})
}

export function sendMethodNotAllowed(res, methods) {
  const allow = methods.map((method) => method.toUpperCase()).join(', ')
  sendError(res, 405, 'method-not-allowed', {
    message: `这个地址只接受 ${allow}。`,
    hint: `用 ${allow} 重新请求；GET 与 POST 的端点不通用。`,
    headers: { allow }
  })
}

/** 请求体是否真的存在；只有非空体才要求 JSON Content-Type。 */
export function hasBody(req) {
  const transferEncoding = headerOf(req, 'transfer-encoding')
  if (typeof transferEncoding === 'string' && transferEncoding !== '') return true
  const length = Number(headerOf(req, 'content-length'))
  return Number.isFinite(length) && length > 0
}

export function isJsonContentType(req) {
  const value = headerOf(req, 'content-type')
  if (typeof value !== 'string') return false
  return value.split(';')[0].trim().toLowerCase() === 'application/json'
}

/**
 * 写操作的来源判定（契约 §1）。
 *
 * 只拒绝**有明确外站证据**的请求，其余放行——这条规则是被真实桌面端纠正过的：
 * 起初写成「既没有 Origin 也没有 Sec-Fetch-Site 就拒绝」，结果官方桌面壳的
 * `forwardWebRequest` 恰好会剥掉这两个头，导致 Electron 里的安装/卸载/刷新全部 403。
 *
 * 判定顺序：
 *  1. `Origin: dsh-app://app|shell` → 官方桌面壳，放行（Origin 由浏览器写死，页面脚本伪造不了）；
 *  2. `Sec-Fetch-Site: cross-site` → 明确的跨站请求，拒绝；
 *  3. 有 `Origin` → 与 `Host` 比 host，一致才放行（不一致即第三方页面）；
 *  4. 两个头都没有 → 只有来自回环地址才放行（桌面壳转发、本地脚本）；
 *  5. 只有 `Sec-Fetch-Site` → 仅 `same-origin` 放行。
 */
export function isSameOrigin(req) {
  const originRaw = headerOf(req, 'origin')
  const origin = typeof originRaw === 'string' ? originRaw.trim() : ''
  const siteRaw = headerOf(req, 'sec-fetch-site')
  const site = typeof siteRaw === 'string' ? siteRaw.trim().toLowerCase() : ''

  if (origin !== '' && DESKTOP_SHELL_ORIGINS.has(origin)) return true
  if (site === 'cross-site') return false
  if (origin !== '') {
    const host = headerOf(req, 'host')
    if (typeof host !== 'string' || host.trim() === '') return false
    let originHost
    try {
      originHost = new URL(origin).host
    } catch {
      return false
    }
    return originHost.toLowerCase() === host.trim().toLowerCase()
  }
  if (site === '') return isLoopbackRequest(req)
  return SAME_ORIGIN_FETCH_SITES.has(site)
}

/** 同源不过就自己写 403；返回 false 表示调用方应立刻收工。 */
export function requireSameOrigin(req, res) {
  if (isSameOrigin(req)) return true
  // 把收到的判定信号如实写进 hint：跨站被拒时，用户/脚本需要知道是哪一个头导致的，
  // 否则只能在「403 cross-origin」和猜之间来回（桌面端曾因壳剥掉这些头而全部被拒）。
  const origin = headerOf(req, 'origin') ?? '（无）'
  const site = headerOf(req, 'sec-fetch-site') ?? '（无）'
  const address = req?.socket?.remoteAddress ?? '（未知）'
  sendError(res, 403, 'cross-origin', {
    hint: `市场只接受来自本页面的写请求。本次收到：Origin=${origin}、Sec-Fetch-Site=${site}、来源地址=${address}。`
      + '在本页内重试；脚本请带上 Origin 或 Sec-Fetch-Site: same-origin，桌面端请从应用内操作。'
  })
  return false
}

/**
 * Peer owner 授权（MARKET-SAFE-01）。
 *
 * 官方 WebServer 在 `webserver/authorize` 认证通过后把 PeerScope 作为 handler 的第三个参数传入
 * （见 @deepseek-ai/dsh-host-webserver WebRoute.handler 与 dsh-client-connection rpc-host.ts 对
 * Exact Connection Fetch 路由的处理：`peer.principal.kind !== 'owner'` 一律 403）。
 * 同源校验只防跨站伪造，不构成 owner 授权；匿名准入（anonymous）或非 owner 身份一律拒绝。
 */
export function isOwnerPeer(peer) {
  return peer !== null && typeof peer === 'object' && peer.principal !== null
    && typeof peer.principal === 'object' && peer.principal.kind === 'owner'
}

/** 非 owner（含缺失 peer）返回 403 owner-required 并返回 false；owner 返回 true。 */
export function requireOwnerPeer(req, res, peer) {
  if (isOwnerPeer(peer)) return true
  const kind = peer && peer.principal && typeof peer.principal.kind === 'string' ? peer.principal.kind : 'anonymous'
  sendError(res, 403, 'owner-required', {
    message: '只有 DSH 所有者（owner）才能使用插件市场接口。',
    hint: `当前请求身份为 ${kind}（非 owner）。请用 DSH 所有者身份登录后重试；安装、卸载与更新插件属于所有者权限。`
  })
  return false
}

/**
 * 宿主 `ChangeResult.application` 的**封闭集合**（契约 §2.4，与内核 ChangeResult 对齐）。
 *
 * 为什么要单独列出来：原先三处判定都写 `application !== 'failed'`，于是**任何**认不出来
 * 的取值都会滑进 ok:true。复现（`_verify/application-shapes.mjs`，真调 sendChangeResult）：
 * `application:'unknown'` / `'appliedd'` / 数字 1 ⇒ 全部报成功。宿主升级后新增一个状态、
 * 或换了措辞，市场就把「看不懂的结果」说成「装好了」——用户看到绿色成功、插件没落地。
 * 这与 v1.2.0 修掉的「只看 error 会把 failed 报成成功」是同一类假成功，只是换了个入口。
 */
export const CHANGE_APPLICATIONS = new Set([
  'applied',
  'restart-required',
  'overridden',
  'failed',
  'cancelled'
])

/** 认得出来、且代表「事情确实办了」的取值。 */
export const APPLIED_APPLICATIONS = new Set(['applied', 'restart-required', 'overridden'])

/**
 * 一条变更结果到底算不算成功——三处调用点（sendChangeResult、/toggle、self-update.apply）
 * **共用这一条规则**。三处各自手写时已经漂移过一次（v1.2.0 的独立审计就是量出
 * self-update 少判了 pendingBuilds 与空结果），所以这里收成一份。
 *
 * @param application - 归一后的 application（字符串或 null）。
 * @param hasError - 宿主是否带了 error。
 * @param pendingCount - pendingBuilds 条数（非空表示「等你批准」，不是失败到底）。
 * @param confirmed - 宿主是否真的回过话（空结果 `{}` 没资格谈成功）。
 */
export function changeResultOk(options = {}) {
  const application = typeof options.application === 'string' ? options.application : null
  // cancelled 恒为 true：用户自己取消的，客户端要靠 application 渲染「已取消」，
  // ok:false 会让 requestJSON 直接抛错、那条文案永远不可达。
  if (application === 'cancelled') return true
  if (Number(options.pendingCount) > 0) return true
  if (options.confirmed === false) return false
  if (options.hasError) return false
  // 关键收紧：认不出来 ⇒ 不算成功（原先只排除 'failed'）。
  return application !== null && APPLIED_APPLICATIONS.has(application)
}

/**
 * 读请求体：上限 64 KiB，超过就停下不再累积（把响应交给调用方写）。
 * 返回 `{ ok:true, value }` 或 `{ ok:false, status, code, message, hint }`。
 *
 * **必须有读取超时**（v1.2.0 修）：原来只有 `end` 与 `error` 两个出口，所以一个客户端
 * 发了 `Content-Length: 100`、只给 10 字节就**保持连接不动**时，这个 Promise 永远不 settle
 * ——handler 和 socket 一起无限期挂着（独立审计实测：卡住 2.5s 也不 settle，
 * `p58_stall.mjs`）。宿主默认 `requestTimeout` 是 300s，靠它兜底也意味着一个连接
 * 能占住 handler 五分钟。这里自己给 10 秒上限：写操作（安装/开关/刷新）的请求体
 * 只有几百字节，正常客户端在毫秒级就发完了，10 秒只可能命中「坏了/被掐住」的连接。
 * 到点按 `bad-request` 明确回错，而不是让调用方一直等。
 *
 * `bodyComplete`（审查 TASK-02 补）：是否在 'end'（请求体真的读完）时结算。
 * 超时/超限/断开 ⇒ false；读成功与「读完了但内容坏」⇒ true。调用方用它决定
 * 连接的收尾，而不是猜「是不是出错了」——这两种失败对连接的含义完全不同。
 */
export const BODY_READ_TIMEOUT_MS = 10_000

export function readJsonBody(req, limit = MAX_BODY_BYTES, timeoutMs = BODY_READ_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const chunks = []
    let size = 0
    let settled = false
    let timer = null
    const finish = (result) => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      resolve(result)
    }

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        finish({
          ok: false,
          status: 408,
          code: 'bad-request',
          message: '请求体读到一半就超时了。',
          hint: '网络可能不稳定；重新提交一次。',
          bodyComplete: false
        })
      }, timeoutMs)
      // 定时器不该自己拖住进程退出（宿主还有 HTTP server 在跑，unref 无副作用）。
      if (typeof timer.unref === 'function') timer.unref()
    }

    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        finish({
          ok: false,
          status: 400,
          code: 'bad-request',
          message: `请求体超过 ${Math.round(limit / 1024)} KiB 上限。`,
          hint: '这个接口只收很小的 JSON；去掉多余内容后重试。',
          bodyComplete: false
        })
        // 继续把剩下的字节读掉，否则客户端可能收到 ECONNRESET 而不是上面的说明。
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })

    req.on('end', () => {
      if (settled) return
      if (size === 0) {
        // 空体：请求在协议层面已经完整，连接可以复用。
        finish({ ok: true, value: null, bodyComplete: true })
        return
      }
      const text = Buffer.concat(chunks).toString('utf8')
      try {
        finish({ ok: true, value: JSON.parse(text), bodyComplete: true })
      } catch {
        // 体读完了、只是内容坏：请求已完整，连接**不该**被服务端单方面关掉。
        finish({
          ok: false,
          status: 400,
          code: 'bad-request',
          message: '请求体不是合法的 JSON。',
          hint: '检查 JSON 语法（引号、逗号）后重试。',
          bodyComplete: true
        })
      }
    })

    req.on('error', () => {
      finish({
        ok: false,
        status: 400,
        code: 'bad-request',
        message: '请求体读到一半就断了。',
        hint: '重新提交一次。',
        bodyComplete: false
      })
    })
  })
}

/**
 * 把「Content-Type 校验 + 读体 + 必须是对象」三步合成一步，失败时顺手写响应。
 *
 * **收尾规则（审查 TASK-02，实测选的）**：凡是写错误响应而请求体**没有被读完**
 * （`bodyComplete !== true`，或压根没开始读体的 Content-Type 早拒）的那条路径，
 * 响应加 `Connection: close`。原因：那条请求在 Node 内部仍算「进行中」，
 * keep-alive 连接既不能复用也不会自己关——实测 50 个卡半截的请求就挂 50 条连接，
 * 慢客户端能一点点耗尽宿主 socket 表。
 * 为什么选 close 头而不是动 socket（同一形状下逐个量的，见 verify/body-lifecycle.test.mjs 头注）：
 * close 头 8/8 收到响应 + 8/8 释放且**不碰任何句柄**；`req.resume()` 单独用 0/8 释放
 * （「把剩下的读掉就好」这个直觉在这条路上是错的）；`res.detachSocket()` 在 Node 24
 * 直接抛 ERR_INTERNAL_ASSERTION；destroy 类虽也能释放，但能优雅关就别掐——
 * 掐了客户端会把 ECONNRESET 当传输失败去**重试写操作**。
 * 反之，体已读完的失败（非法 JSON / 不是对象）**不加** close：连接本可复用，
 * 对所有失败一刀切会误伤浏览器 keep-alive 的正常报错路径（回归里有反向断言）。
 */
export async function readJsonObject(req, res, timeoutMs = BODY_READ_TIMEOUT_MS, limit = MAX_BODY_BYTES) {
  if (hasBody(req) && !isJsonContentType(req)) {
    sendError(res, 400, 'bad-request', {
      message: '请求体必须是 application/json。',
      hint: '把 Content-Type 设为 application/json 后重试。',
      // 这条路径从没开始读体：请求同样停在「进行中」，收尾规则一致。
      headers: { connection: 'close' }
    })
    return { ok: false }
  }
  const read = await readJsonBody(req, limit, timeoutMs)
  if (read.ok !== true) {
    sendError(res, read.status, read.code, {
      message: read.message,
      hint: read.hint,
      ...(read.bodyComplete === true ? {} : { headers: { connection: 'close' } })
    })
    return { ok: false }
  }
  // 空体交给字段校验报「缺哪个字段」，比在这里硬说一句「没有 body」更有用。
  if (read.value === null) return { ok: true, value: {} }
  if (typeof read.value !== 'object' || Array.isArray(read.value)) {
    sendError(res, 400, 'bad-request', {
      message: '请求体必须是一个 JSON 对象。',
      hint: '用 { "字段": 值 } 的形式提交。'
    })
    return { ok: false }
  }
  return { ok: true, value: read.value }
}

/** 查询参数：字符串，缺省空串；超长直接报错而不是截断（截断会让人搜到错的结果）。 */
export function pickQueryText(params, name, options = {}) {
  const raw = params.get(name)
  if (raw === null) return { ok: true, value: '' }
  const value = raw.trim()
  const maxLength = Number.isFinite(options.maxLength) ? options.maxLength : undefined
  if (maxLength !== undefined && value.length > maxLength) {
    return {
      ok: false,
      message: `参数 ${name} 超过 ${maxLength} 个字符。`,
      hint: `缩短 ${name} 后重试。`
    }
  }
  return { ok: true, value }
}

/** 查询参数：整数，带范围与缺省值。 */
export function pickQueryInt(params, name, options = {}) {
  const min = Number.isFinite(options.min) ? options.min : 1
  const max = Number.isFinite(options.max) ? options.max : Number.MAX_SAFE_INTEGER
  const raw = params.get(name)
  if (raw === null || raw.trim() === '') return { ok: true, value: options.fallback }
  const text = raw.trim()
  if (!/^\d+$/.test(text)) {
    return { ok: false, message: `参数 ${name} 必须是整数。`, hint: `${name} 用 ${min} 到 ${max} 之间的整数。` }
  }
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    return { ok: false, message: `参数 ${name} 超出取值范围。`, hint: `${name} 用 ${min} 到 ${max} 之间的整数。` }
  }
  return { ok: true, value }
}

/** 查询参数：枚举值，缺省 fallback；不认识的值报错而不是悄悄回默认。 */
export function pickQueryEnum(params, name, allowed, fallback) {
  const raw = params.get(name)
  if (raw === null || raw.trim() === '') return { ok: true, value: fallback }
  const value = raw.trim()
  if (!allowed.includes(value)) {
    return { ok: false, message: `参数 ${name} 的取值不认识。`, hint: `${name} 只能是 ${allowed.join(' / ')}。` }
  }
  return { ok: true, value }
}

/** 查询参数：0/1 开关。 */
export function pickQueryFlag(params, name) {
  const raw = params.get(name)
  if (raw === null || raw === '') return { ok: true, value: false }
  if (raw === '0') return { ok: true, value: false }
  if (raw === '1') return { ok: true, value: true }
  return { ok: false, message: `参数 ${name} 只能是 0 或 1。`, hint: `去掉 ${name}，或填 0 / 1。` }
}

/**
 * 方法分发：契约要求一条 prefix 路由内部分发（重复注册 (kind,path) 会 throw）。
 * 这里把「路径不存在 → 404」「方法不匹配 → 405」挡在业务代码之外，
 * 业务 handler 只需假设自己拿到了正确的路径与方法。
 */
export function createRouteTable() {
  const routes = new Map()

  const table = {
    on(path, methods, handler) {
      const key = normalizePath(path)
      routes.set(key, { methods: methods.map((method) => method.toUpperCase()), handler })
      return table
    },
    paths() {
      return [...routes.keys()]
    },
    async dispatch(req, res) {
      let url
      try {
        url = new URL(typeof req.url === 'string' && req.url !== '' ? req.url : '/', 'http://localhost')
      } catch {
        sendError(res, 400, 'bad-request', { message: '请求地址无法解析。', hint: '检查请求的 URL。' })
        return
      }
      const pathname = normalizePath(url.pathname)
      const route = routes.get(pathname)
      if (route === undefined) {
        sendError(res, 404, 'not-found', {
          message: `没有 ${pathname} 这个接口。`,
          hint: `可用接口：${[...routes.keys()].join('、')}。`
        })
        return
      }
      const method = typeof req.method === 'string' ? req.method.toUpperCase() : 'GET'
      if (!route.methods.includes(method)) {
        sendMethodNotAllowed(res, route.methods)
        return
      }
      await route.handler(req, res, url)
    }
  }

  return table
}
