# 插件市场接口契约（冻结版 v1.0.0）

本文件是 host 半与 client 半之间唯一的接口来源。两侧都按本文件实现，**不要单方面修改**；需要变更时先通知 Lead。

## 0. 标识

| 项 | 值 |
|---|---|
| npm 包名 | `deepseek-harness-market` |
| 客户端 bundle id | `deepseek-harness-market`（必须与包名一致） |
| Loader 行 id（cordis.patch.yml） | `plugin-market` |
| main 面板 key | `plugin-market` |
| 侧边栏底部入口 id | `plugin-market`（`sidebar.footer.action`） |
| 版本 | `1.0.0` |
| 路由前缀 | `/plugin-market` |

## 1. 通用约定

- 所有响应 `Content-Type: application/json; charset=utf-8`，`Cache-Control: no-store`。
- 成功：`{ "ok": true, ... }`。失败：`{ "ok": false, "error": { "code": string, "message": string, "hint"?: string } }`。
- 失败同时使用语义化 HTTP 状态码：`400` 参数错误 / `403` 跨站请求 / `404` 未知路径 / `405` 方法不允许 / `502` 目录源不可用 / `504` 目录源超时 / `500` 内部错误。
- POST 的写操作只接受「有可信来源证据」的请求，判定顺序（实现见 `lib/http.js` 的 `isSameOrigin`）：
  1. `Origin: dsh-app://app` 或 `dsh-app://shell` → 放行（官方 Electron 桌面壳的页面 origin，页面脚本无法伪造 Origin）；
  2. `Sec-Fetch-Site: cross-site` → 拒绝；
  3. 有 `Origin` → 其 host 必须与 `Host` 一致，否则拒绝；
  4. **两个头都不存在 → 仅当客户端是回环地址时放行**；
  5. 只有 `Sec-Fetch-Site` → 仅 `same-origin` 放行。
  拒绝时返回 `403 cross-origin`，且 `hint` 里如实带上收到的 `Origin` / `Sec-Fetch-Site` / 来源地址，便于定位。
  **第 4 条是真实环境纠正过的**：官方桌面壳 `dsh-desktop-host` 的 `forwardWebRequest` 在转发前会删除
  `Host`、`Origin`、`Cookie`、`Sec-Fetch-Site`（再补上宿主 cookie），所以桌面端写请求天然不带这两个头；
  早期把它当跨站，导致 Electron 里的安装/卸载/开关/刷新全部 403。
  同时 `Content-Type` 必须是 `application/json`，请求体上限 64 KiB。
  **读取有 10 秒上限**（v1.2.0）：只挂 `end`/`error` 时，客户端声明 `Content-Length: 100`、
  只发 10 字节后保持连接不动，会让这个 Promise **永不 settle**——handler 与 socket 一起
  无限期挂着（宿主默认 `requestTimeout` 300s 也只是把「永远」变成「五分钟」）。
  到点按 `bad-request` 明确回错。
  - **请求体没读完就写错误响应时，响应带 `Connection: close`**（TASK-02）：超时 / 超过 64 KiB /
    读到一半断开，以及压根没开始读体的 Content-Type 早拒，这四种形状的共同点是那条请求在
    Node 内部仍算「进行中」——keep-alive 连接既不能复用也不会自己关。实测（本机 Node v24）：
    修复前超时响应能送达（8/8 收到 408）但**连接释放 0/8**，50 个卡半截的请求就挂 50 条连接，
    慢客户端可以把宿主 socket 表一点点耗光。收尾手段同样是量的：`Connection: close` 头
    8/8 送达 + 8/8 释放且**不碰任何句柄**；`req.resume()` 单独用 0/8 释放（「把剩下的读掉就好」
    在这条路上是错的）；`res.detachSocket()` 在 Node 24 直接抛 `ERR_INTERNAL_ASSERTION`；
    destroy 类虽能释放但会把 ECONNRESET 甩给客户端，诱发它**重试写操作**——能优雅关就不掐。
    **判据精确到「没读完」**：请求体已读完、只是内容坏的失败（非法 JSON / 不是对象）**不加**
    `close`——那条连接本可复用，对所有失败一刀切会误伤浏览器 keep-alive 的正常报错路径。
    回归见 `verify/body-lifecycle.test.mjs`（含这一正一反两条对照）。
- 错误码清单：`bad-request`、`cross-origin`、`method-not-allowed`、`not-found`、`catalog-unavailable`、`catalog-timeout`、`manager-unavailable`、`not-in-catalog`、`install-failed`、`remove-failed`、`toggle-failed`、`restart-failed`、`restart-unsupported`、`not-allowed`、`internal`。
- 面向用户的 `message`/`hint` 用中文短句，遵守「发生了什么 / 为什么 / 现在怎么办」。

## 2. host 路由

### 2.1 `GET /plugin-market/status`

```json
{
  "ok": true,
  "plugin": { "name": "deepseek-harness-market", "version": "1.0.0" },
  "host": { "dsh": "0.2.0-rc.2", "node": "v22.19.0", "platform": "win32", "profile": "desktop" },
  "manager": { "available": true, "registries": { "registry": null, "fallbackRegistries": [], "resolved": null } },
  "catalog": { "source": "https://awesome-dsh-plugin.com/plugins.json", "count": 4412, "updated": "2026-10-01", "fetchedAt": "2026-10-03T12:00:00.000Z", "stale": false, "error": null }
}
```

- `manager.available=false` 表示宿主没有 `pluginManager` 服务，市场只读（浏览/搜索可用，安装类按钮禁用）。
- **本端点绝不发起网络请求**：`catalog` 只反映当前内存缓存，无缓存时为 `null`（UI 用它判断「还没抓过」而不是「抓失败」）。目录的首次抓取只由 `/catalog`、`/installed`、`/refresh` 触发。
- `host.dsh` 取值顺序：`ctx.get('profileContext')`（若存在）→ `process.env.DSH_VERSION` → `null`。

### 2.2 `GET /plugin-market/catalog`

Query 参数（全部可选，未知参数忽略）：

| 参数 | 取值 | 默认 |
|---|---|---|
| `query` | 字符串，≤128 字符 | 空 |
| `category` | 分类 id 或 `all` | `all` |
| `sort` | `top`（star 降序）/ `new`（added 降序）/ `downloads`（下载降序）/ `name`（名称升序） | `top` |
| `page` | ≥1 整数 | `1` |
| `pageSize` | 1..100 整数 | `24` |
| `installed` | `0`/`1`，仅返回已安装项 | `0` |
| `updates` | `0`/`1`，仅返回有更新的项 | `0` |

响应：

```json
{
  "ok": true,
  "catalog": { "count": 4412, "filtered": 312, "updated": "2026-10-01",
               "fetchedAt": "2026-10-03T12:00:00.000Z",
               "source": "https://awesome-dsh-plugin.com/plugins.json", "stale": false },
  "page": { "page": 1, "pageSize": 24, "total": 312, "pages": 13 },
  "categories": [ { "id": "ui", "zh": "UI 增强", "en": "UI Enhancements", "count": 420 } ],
  "items": [
    {
      "id": "AnonyJcy/dsh-j-space",
      "name": "dsh-j-space",
      "owner": "AnonyJcy",
      "npm": "@anonyjcy/dsh-j-space",
      "spec": "@anonyjcy/dsh-j-space",
      "installable": true,
      "version": "1.2.2",
      "category": "agi",
      "description": { "zh": "…", "en": "…" },
      "url": "https://github.com/AnonyJcy/dsh-j-space",
      "page": "https://awesome-dsh-plugin.com/p/AnonyJcy/dsh-j-space/",
      "stars": 4,
      "downloads": 1156,
      "downloadsStart": "2026-09-18",
      "downloadsEnd": "2026-10-17",
      "downloadsCheckedAt": "2026-10-18T00:00:00.000Z",
      "added": "2026-09-20",
      "capabilities": ["fs-read"],
      "capabilityRedLines": [],
      "capabilityCheckedAt": "2026-10-17T00:00:00.000Z",
      "screenshots": ["https://raw.githubusercontent.com/AnonyJcy/dsh-j-space/HEAD/assets/a.png"],
      "tarball": null,
      "install": "dsh plugin --profile web add @anonyjcy/dsh-j-space",
      "installed": false,
      "installedVersion": null,
      "enabled": null,
      "updateAvailable": false
    }
  ]
}
```

- `id` = `owner/name`（目录内唯一）。`spec` 优先级：`npm` → `url`（git 仓库地址）→ `null`；`spec` 为 `null` 时 `installable=false`。
- **上游目录新字段（v1.3.0 适配）**。权威 schema 在数据源仓库的 `scripts/build-site.mjs`
  （`https://github.com/awesome-dsh-plugin/awesome-dsh-plugin`，经 npm 包 `dsh-plugin-catalog`
  镜像发布）。实测 2026-10-18 快照 5786 条：
  - `capabilities` / `capabilityRedLines` / `capabilityCheckedAt`（各 5275 条）：能力披露三件套。
    **`null` = 未扫描**（上游原话：「an entry absent here was NOT scanned — the surfaces print
    that as 未检出, never as clean」），**`[]` = 扫过、没发现**，**非空 = 扫过、有内容**。
    三者必须分开渲染：把未扫描画成空白/绿色等于给没检查过的插件背书。
    实测 597 条有红线，其中 `reads credentials/secrets AND has network access` **481 条**、
    `runs code at install time (postinstall)` **22 条**、指向云元数据 `169.254.169.254` 的 7 条。
    红线文案**原样透传、不翻译**：它是检测器的原话，改写会让用户以为是我们自己验证过。
  - `screenshots`（1289 条 / 3650 个 URL）：截图。上游白名单只有 GitHub 自家 host
    （`raw.githubusercontent.com` / `user-images.githubusercontent.com` /
    `camo.githubusercontent.com` / `github.com`），理由是「a third-party image host would let
    a list PR plant a tracking pixel in every storefront user's browser」。
    **市场自己再校验一遍**（https + 白名单 host，逐条丢弃不合规的）：上游今天合规不代表
    缓存里的旧数据合规，而这条约束的价值恰恰是防数据被投毒。
  - `downloads` 的 **`null` ≠ `0`**：上游原话「null for the ~60% of entries with no npm package
    at all — a coverage gap, not a zero. Consumers must tell "not published" apart from
    "published, unused"」。实测 null **2839 条**（无 npm 2819 + 有 npm 但未探到 20），
    而真 0 是 **0 条**。`downloadsStart`/`downloadsEnd`（2947 条）给出统计区间（**近 30 天**），
    `downloadsCheckedAt` 是探测时间。
  - `tarball`（581 条）：作者声明的预构建产物。上游说明：有些插件只发布构建产物、从源码装不了，
    `github:owner/repo` 会给用户一条**坏命令**。它是会被塞进命令行的字符串，所以形状收紧为
    **https 且以 `.tgz` / `.tar.gz` 结尾**，其余一律置 `null`。
- `installed` 依据宿主 `pluginManager.listBundles()` 的 `name` 匹配，**按身份可信度分层**（v1.1.6）：
  1. **npm 名**（含 scope，大小写不敏感）——权威身份；
  2. **仓库身份** `owner/repo` 与 `@owner/repo`（`repo` 取**仓库名**：`/<owner>/<repo>/…` 的前两段，
     不是 URL 最后一段——后者会让 monorepo 子目录地址退化成 `dsh`/`bundle` 这类通用词，
     实测 4412 条里 471 条带 `/tree/…`、435 条最后一段不等于仓库名）。这两个键是**共享**的：
     同一仓库的多个子插件（`name` 形如 `repo#sub`，真实目录 50 个仓库有 2 条以上）装了该仓库就一起认回；
     `@owner/repo` 同时覆盖「从 git 地址安装、package.json 带 scope」的合法场景（1431 条）。
  3. **裸仓库名**——只在**同一个仓库**的多条之间共享；不同 owner 争用同名时判歧义、不匹配。
  **不再把 `@scope/name` 剥掉 scope 去查**：那会让目录里不存在的 `@随便/<name>` 命中同名的另一个包
  （假「已安装/可更新」，点更新还会装成别的包）。差别在 **owner 要不要对上**。
- `updateAvailable`：**仅当目录版本严格高于已安装版本**时为 `true`（`compareVersions(catalogVersion, installedVersion) > 0`）；版本相同、目录版本更低、任一侧缺失或不可比较 → `false`。`latest` 始终是目录里的当前版本（可低于已装版本），UI 不得据此渲染「更新」按钮。
- `page`：请求值超出末页时**收敛到末页**（v1.1.6），响应额外带 `page.requestedPage` 反映原始请求值；`total` 始终是筛选后的真实条数，`pages = max(1, ceil(total/pageSize))`。
- `categories` 只包含目录里存在且计数 >0 的分类，按 `count` 降序。
- `query` 匹配 `id`/`name`/`owner`/`npm`/描述/能力，以及**地址形状**的词才参与匹配的 `url`
  （粘贴 `https://github.com/owner/repo` 能精确命中；搜 `github` 这类通用词不会因为每条都有
  github 地址就返回全量）。空白分隔的多个词是「与」语义，按字段归一化（小写 + NFKD 去变音符号，
  `jose` 能搜到 `José`）。
- `sort` 是**全序**：四种排序都在末尾用 `id` 兜底，保证同样的数据得到同样的分页（否则完全并列的条目由输入顺序决定先后，一次刷新就可能换页位）。
- 目录缓存 10 分钟；过期后刷新失败时返回上次缓存并置 `stale: true`；完全无缓存时 `502 catalog-unavailable`。
  `stale:true` 时 `catalog.error` 是**字符串错误码**（如 `catalog-timeout`），**`/catalog` 与 `/status`
  都带这个字段**——客户端就靠它显示过期原因，缺了横幅只会写「原因未知」。

### 2.3 `GET /plugin-market/installed`

```json
{
  "ok": true,
  "bundles": [
    { "name": "@feiyang666/dsh-usage-plugin", "version": "1.18.0", "description": "…",
      "enabled": true, "installed": true, "removable": true, "official": false, "market": false,
      "error": null,
      "rows": [ { "rowId": "usage-plugin", "moduleName": "@feiyang666/dsh-usage-plugin", "entryId": "usage-plugin" } ],
      "latest": "1.18.0", "updateAvailable": false, "updateSpec": "@feiyang666/dsh-usage-plugin" }
  ],
  "plugins": [
    { "entryId": "usage-plugin", "moduleName": "@feiyang666/dsh-usage-plugin",
      "enabled": true, "fiberPhase": "active", "title": null, "bundle": "@feiyang666/dsh-usage-plugin" }
  ]
}
```

- `bundles` 直接投影 `pluginManager.listBundles()`：`name`、`version`、`description`、`enabled`、`installed`、`removable`、`rows`；`official` = 名称以 `@deepseek-ai/` 开头；`market` = 名称为 `deepseek-harness-market`。
- `error` 为 `null` 或 `{ "code": string, "diagnostic"?: string }`。
- `latest` / `updateAvailable` 通过与目录缓存 join 得到；目录不可用时为 `null` / `false`。`latest` = 目录当前版本（可能低于已装版本）；`updateAvailable` 仅当目录版本 **严格更高** 时为 `true`。
- `updateSpec`（v1.3.0 新增）：**这条目录条目真正该用的安装 spec**（`npm` → 仓库地址），取自
  与 `latest` **同一条**匹配结果（同一个循环里取，避免「显示更新到 2.0.0、实际装 1.0.0 那条的 spec」）。
  取不到（没匹配上 / 该条目不可安装）为 `null`。

  **客户端「更新」必须用它，不能拿 `bundle.name` 顶替**——这是一条被实测的硬约束：
  §2.4 的显式 `spec` 分支只认 `spec`/`npm`/`url` **三个键，不认 `item.name`**，而决定「哪条算可更新」的
  `matchBundle` 是**认 name** 的。两处口径不一致，于是「npm 为空、只有仓库地址」的条目（实测真实目录
  5786 条里 **2819 条**）会显示「更新到 x.y.z」，点下去发的是包名 → `400 not-in-catalog`，
  实测 **2819/2819 全部失败**。

  不修在宿主匹配上（把 `item.name` 加进 spec 分支）是**有意的**：显式 spec 分支是安全约束，
  保证「装什么」只能落在目录里**唯一确定**的条目上；`name` 有重名（真实目录里 `dsh-pua` 同时属于
  两个 owner），按 name 猜就会装错包。客户端拿不到 `updateSpec`（老宿主 / 该字段缺失 / 空串）时
  退回 `bundle.name`，行为与 v1.2.0 完全一致。
- `plugins` 投影 `pluginManager.listPlugins()`，额外字段：`title`（本地化标题，取不到为 `null`）、`bundle`（该 entry 所属 bundle 名，取不到为 `null`）。
- `manager.available=false` 时：`bundles: []`、`plugins: []`，并额外返回 `"manager": { "available": false }`。

### 2.4 `POST /plugin-market/install`

请求：

```json
{ "name": "AnonyJcy/dsh-j-space", "spec": "@anonyjcy/dsh-j-space",
  "requestId": "uuid-可选", "approvedBuilds": ["sharp"], "kind": "update",
  "async": true }
```

- **`async`（v1.3.5，可选）**：显式 `true` 时**请求受理即返回**，真正的 pnpm 在宿主后台跑，
  结果靠 `GET /install-jobs` 追（§2.11）。**不传时行为与 v1.3.4 完全一致**（等到底再回）——
  这是接口形状的变化，不该让不知道它的调用方突然收到 202。
  **校验仍在前台**：参数缺失、不在目录、重名、不允许安装等 `4xx` 一律当场返回，不进队列。
  **状态码区分「有没有真的新起作业」**（真机实测后修正）：
  `202` = 新起了一个作业（去追结果）；`200` = 没有新起——已在队列里（`deduped`）
  或刚装好过（`alreadyDone`）。把后两者也说成「已受理」是撒谎：客户端会以为又要等一轮。
- `spec` 可省略：服务端按 `name`（目录 id 或 npm 名，大小写不敏感）在目录里查 `spec`。
- `spec` 显式给出时必须在目录里存在（等于某个条目的 `spec`、`npm` 或 `url`），否则 `400 not-in-catalog`（安全约束：只允许装目录内的插件）。
- **`kind`（v1.3.0，可选）**：`"install"` 或 `"update"`。客户端把「更新到 x.y.z」标成 `"update"`。
  服务端**只在 `kind === "update"` 时**把 spec 改写成 npm tarball URL
  （`https://registry.npmjs.org/<name>/-/<base>-<ver>.tgz`，scoped 包的文件名只取最后一段）。
  **为什么必须这么改**：宿主管家 `PluginManager.installBundle` 里有守卫
  `if (hmr !== void 0 && known !== void 0 && Object.hasOwn(before, known)) throw already-installed`，
  而 `specPackageName()` 对 **registry 形态**的 spec **直接返回包名、不看版本** ⇒ 任何
  `name@1.8.1` 形式的升级只要包已在 dependencies 里就**必然**被拒；宿主也没有
  upgrade/update/allowReinstall 入口，`removeBundle` 又会对正在加载的插件抛 `stop-profile`。
  tarball 形态下 `known` 是 `undefined`（它在 dependencies 里找不到 spec 字面相等的 dep），
  守卫不成立，pnpm 照常执行升级。实测佐证：`pnpm add dsh-web-search-free@1.8.1 --lockfile-only`
  在用户 profile 上输出「✓ Lockfile passes supply-chain policies」+ Done（声明本是 `^1.8.0`）
  —— 东西能升，纯粹是入口被宿主的守卫挡了。
  改写有**三条安全边界**：只在 `kind="update"` 时；**必须在校验 spec 落在目录里之后**
  （否则成了任意包安装器）；版本必须像 semver 定值（`latest`/range 原样返回）。
  回归：`verify/update-path.test.mjs`（8 条，含「目录校验必须排在改写之前」这条顺序断言）。
- **服务端把裸 npm 名钉上目录版本**（v1.1.4）：命中条目的 `spec` 等于其 `npm` 且 `version` 像 semver 时，
  实际传给 `installBundle` 的是 `name@version`（如 `dsh-context@0.63.0`）。原因：pnpm 11 对
  「已存在的依赖 + 裸名」的 `pnpm add` 是幂等的（打印 `Already up to date`、不动 `package.json`），
  不带版本的更新永远不会换版本，而宿主还会按「本来就装着」回 `restart-required`——界面就成了
  「已安装，重启后生效 → 可更新角标一直是 2」的死循环。spec 是 URL（GitHub 条目）、已带版本、
  或版本字段不像 semver 时原样放行；钉版本**只在命中的目录条目内加版本**，不会引入目录外的安装源。
  回归：`verify/install-spec.test.mjs`（源码不变量 + 本地目录 fixture + 假 `pluginManager` 的行为断言）。
- 调用 `pluginManager.installBundle(spec, { requestId, approvedBuilds })`；`requestId` 为空时不传。`approvedBuilds` 为空数组时不传。
- **更新仍撞上 `already-installed` 时**（说明 tarball 改写没生效，例如目录给的 spec 形态特殊），
  返回 `409 already-installed`，`message` 说「宿主认为这个包已经存在」，`hint` 给出可执行的
  `dsh plugin add <name>@<version>` 命令 —— 而不是把宿主的「宿主拒绝了这个操作。」原样传下去。

响应：

```json
{ "ok": true, "changed": true, "application": "applied", "stage": "install",
  "target": "@anonyjcy/dsh-j-space", "enabled": true,
  "error": null, "warnings": [],
  "pendingBuilds": ["sharp"], "output": "…最近 2000 字符 pnpm 输出…" }
```

- `application` ∈ `applied | restart-required | overridden | failed | cancelled`（原样透传）。
- **`ok` 是封闭集合的判定（TASK-02 第三项，v1.3.0）**：上面这五个值就是宿主 `pluginManager`
  方法返回的 `application` 的全部合法值。规则本体在 `lib/http.js` 的 `changeResultOk`，
  install / remove / toggle / self-update 的**安装结果**四处共用一份。
  旧规则 `ok = error === null && application !== 'failed'` 会把**任何读不懂的值**放行——实测
  `unknown` / `appliedd` / 数字 `1` 都得到 `ok:true`，界面渲染成绿色成功（一次没人确认过的操作被
  说成已完成）。现在：不在集合里的 `application` ⇒ `ok=false`，且当宿主没带 `error` 时市场**合成**
  一条带阶段错误码（`install-failed` / `remove-failed` / `toggle-failed`）的说明「宿主回了一个
  市场看不懂的结果」——`application` 仍**原样透传**，诊断时能看到宿主到底回了什么。
  客户端 `noticeFromResult` / `toggleNotice` 有**同一条守卫**（`applicationKnown`）：宿主半缓存在
  进程里、要重启才换（RELEASING §5），而客户端半随 bundle 即时更新 ⇒ 「新客户端 + 旧宿主半」是
  真实可达的混版本窗口，那道闸在服务端半换成新版本之前必须由客户端自己守住。
  **缺省 `application` 字段仍按既有形状默认 `applied`**（老宿主不发这个字段——守卫只拦
  「给了值但读不懂」，不在这里改兼容形状）。
- `error` 非空时为 `{ "code": string, "message": string, "diagnostic"?: string, "incompatible"?: unknown }`；`ok` 与 `error` 一致：`error != null` ⇒ `ok=false`。**另（v1.1.6）**：
  - `application === 'failed'` ⇒ `ok=false`，即使宿主没带 `error`（`ChangeResult.error` 是可选的）；
  - `application === 'cancelled'` ⇒ **恒为** `ok=true`（即使宿主同时带了一个说明原因的 `error`）：
    客户端要按 `application` 渲染「已取消」，`ok=false` 会让它直接抛错、那条文案永远不可达。
  - `pendingBuilds` 非空 ⇒ `ok=true`（v1.2.0）：这是「等你批准构建脚本」，不是失败到底。
- 按 `name` 安装时（`{name}` 或 `{spec}` 均未给出唯一身份），若该 `name` 在目录里对应**多个条目**，返回 `400 bad-request` 并说明「市场不猜」——真实目录 195 个重名（`dsh-memory` 对应 10 条 5 个不同 spec），原先「第一个匹配就装」会装上别人的包。调用方应改用 `id`（`owner/name`）或 `spec`。
- `pendingBuilds`：来自 `ChangeResult.pendingBuilds`；非空表示需要用户批准构建脚本后带着 `approvedBuilds` 重新提交。
- **`activation`（v1.1.7，仅 `install` 路由）**：装完之后**回读**宿主状态的结果，回答 `application` 回答不了的问题——「东西真的落地了吗、落地的是哪个版本、它在跑吗」。
  ```json
  { "state": "live|restart|inert|broken|disabled|unknown", "expected": "0.63.0",
    "installed": "0.63.0", "enabled": true, "versionMatches": true, "reasons": [] }
  ```
  为什么要有它：`application` 说的是宿主**执行**了什么，不是**结果**。`applied` 完全可能对应
  「写进了 `node_modules`，但 profile 的 bundle 列表里从来没有它」——旧版界面照样渲染绿色
  「已安装」，插件却永远不出现。参考实现把这个拆成 `live | restart | inert | broken`，本字段对齐并
  额外做**版本回读**。
  - **判定手段是前后差集，不是猜名字**：`installBundle` 之前记一份 bundle 名字表（小写为键），之后
    再记一份，新出现的那个就是这次装上的。所以不假设「包名 == bundle 名」（两者并不总相等），也不会
    因为一个仓库里包名不同就误报 `inert`。候选名（`npm` / `name` / `id` / 请求里的 spec 与 name）
    只在「没有新名字出现」时用于判断这次是更新已有条目还是什么都没落地。
  - `expected` 取自**目录**（用户点的就是那个版本），不是宿主回显；`installed` 是回读到的真实版本；
    `versionMatches` 为 `false` 即「目录说 0.63.0、磁盘上还是 0.62.3」，**客户端必须改口**，不能再写
    「已更新」。
  - `restart-required` 优先于 `live`：宿主的原话就是还没生效，不因为条目在列表里就改口。
  - **`inert` / `broken` 不算成功**（客户端 `applied:false`）：它们会进「一键更新」的成功计数，
    谎报成功比不说更糟。
  - `unknown` + `reasons` 是**一等结果**，不是兜底：读不回列表（`read-back-unavailable`）、
    没有基线且列表里也找不到它（`no-baseline`）、一次多出多个 bundle 分不清（`ambiguous-bundle`）时
    都不猜。特别注意 `no-baseline` 与 `live` 可以并存——**认不出「谁装上的」，但认得出「它在列表里」**，
    后者才是 `live/inert` 的判据；把已知的「它在跑」降级成 `unknown` 是另一种不诚实。
  - **候选名必须先按「不同名字的个数」去重，再判歧义**（v1.2.0 修的 bug）。`candidates` 里的几个
    字段经常是同一个字符串：`install` 路由传 `[hit?.npm, hit?.name, hit?.id, requestedSpec, requestedName]`，
    而客户端「更新」发的是 `{ name: bundle.name, spec: bundle.name }`，于是 npm / name / requestedSpec /
    requestedName 撞成同一个值。更新一个**已装**插件时 `before` 里已有它（`appeared` 为空），会走到
    「候选命中」分支——若那里数的是**出现次数**，`present.length > 1` 就被误判成「多个候选都命中」，
    一律报 `ambiguous-bundle`、状态降级为 `unknown`。真实目录（4412 条）实测：**2288 个有 npm 的条目
    100% 命中**（修后 0%）。后果有两层：① 一次成功的更新被渲染成 `installUnknown`（「没能回读装载状态」）
    而不是绿色的「已安装并已在运行」；② 更严重的是 **`versionMatches:false` 那条「磁盘上还是旧版、
    更新没落地」的告警会被整个盖掉**——走不到命中分支就根本不会算版本，用户以为更新成功了。
    去重后 `present.length` 才代表不同名字的个数；两个**不同**名字各自命中一个 bundle 时**仍然**必须报
    歧义（回归里有反向断言守着，防止「去重」把真歧义一起抹掉）。
  - **不该谈激活的时刻返回字段缺省**（不是 `null` 也不是 `live`）：`application` 是 `failed`/`cancelled`/
    `overridden`，或 `pendingBuilds` 非空（还在等用户批准构建脚本，回读必然「没落地」，不看得
    `pending` 就会把「等批准」说成 `inert`）。
  - 向后兼容：不传时字段**不出现**，老客户端/老响应形状不受影响；客户端在无该字段时行为与从前完全一致。
  - 回归：`verify/host-contract.test.mjs` 的真调行为断言（8 条）；对应文案与「不算成功」的语义在
    `verify/client-copy.test.mjs`。这 8 处语义**逐个做过变异测试**（每处破坏都必须被测试抓到，实际 8/8 全被抓到）。
- `output`：`packageResult.output` 截断到末尾 2000 字符（可选）。
- **`hotMounted` / `hotMountReason`（v1.3.0 新增，可选）**：宿主返回 `restart-required` 时，市场会**替它**
  把那一步做掉（热挂载，见 §2.4.1）。这两个字段是那次尝试的结果：

  - `hotMounted: true` —— 已经挂进正在运行的组合，**这次改动真的生效了**，不需要重启；
  - `hotMounted: false` + `hotMountReason` —— 试过但没成，原因是给用户看的下一步；此时**照常**
    记入待重启（`/status` 的 `pendingRestart`），横幅该亮就亮；
  - 字段**缺省**表示「本次根本没尝试热挂载」（升级、已经 `live`、认不出是哪个包……），
    客户端不得把它读成失败；老响应形状因此完全不变。

  附带语义：`hotMounted: true` 时 `/status` 的 `pendingRestart` **不含**这个包，且 `activation.state`
  会被改成 `live`（挂上了就是真的在跑，回读不该还说 `restart`）。
- 宿主缺 `pluginManager` ⇒ `502 manager-unavailable`。
- 安装进行中重复提交同名 spec：透传宿主的 `changed:false` 与 `error.code='operation-error'`。
- 错误响应的 `diagnostic`：`sendError` 会**透传** `overrides.diagnostic`（v1.1.6 修——此前只写 message/hint，§2.8 的 diagnostic 永远不会出现在响应里）。

### 2.4.1 热挂载（v1.3.0）：宿主不做的那一步，市场替它做

**为什么需要有这一节**：`pluginManager.installBundle` 对**已经装过**的包在调用 `reload()` **之前**就返回
`restart-required`（内核 `dsh-plugin-manager/lib/index.js:1801`：`if (Object.hasOwn(before, name)) return "restart-required";`
出现在第 1802 行的 `result.warnings = await this.reload()` 之前）。也就是说**升级一个已装的包时，宿主自己从不
尝试热应用**。所以「装完就能用」这条能力不能等宿主给，得市场自己做。

**做法**（`plugin-market/lib/hot-mount.js`，逻辑移植自官方 `dsh-market` 的 `src/hot.ts`，MIT）：

1. 在 `<profile>/.dsh-market/` 写一个只含纯 `- id: 'mkt-<rowId>'` / `name: '<绝对 file:// URL>'` 的 `hot-N.yml`；
2. 用 cordis 的 `Include` 插件把它挂成**市场自己的子树**（`ctx.plugin(HotTree, { path })`）；
3. `Include` 子类屏蔽 `write()`（基类会把树写回它读的那个文件，对一次性输入是纯副作用）；
4. 每次市场启动擦掉这些输入（`cleanHotDir`）——**持久化归 `dsh.profile.bundles`**，这棵子树只活当前进程。

**边界（全部有回归或真机实测）**：

| 情形 | 行为 | 理由 |
|---|---|---|
| patch 是纯 `id`/`name` insert | 挂 | 唯一能安全重放的形状 |
| patch 含 `config:`（块式 / 行内）/ `!!js` / 任何非 `id`/`name` 的键 | **整体作废**，回「重启后生效」 | 那种组合得由宿主按原样组装，挂一半比不挂更坏 |
| 升级（包在装前的列表里就有） | **不挂** | 替换活着的包时 Node 的 ESM 缓存给旧模块，挂上去只是围着旧模块重建 fiber（参考实现 #685 实测） |
| 已经 `applied` 且 `activation.state === 'live'` | 不挂 | 已经在跑，再挂会插第二个条目、前缀路由注册两遍 |
| `client-only`（有 `dsh.client`、无 `dsh.bundle`） | 挂一行 no-op shim | 否则 client-modules 永远不提供它的 bundle |
| 认不出这次装的是哪个包 | 不挂 | 不猜一个名字去挂别人的目录 |
| 目录不在 `node_modules` 下 | 不挂，并**如实说找不到目录** | 不能报一个假的「没有 bundle patch」 |
| 挂载超时（默认 10s，`DSHM_HOT_MOUNT_TIMEOUT_MS`） | 销毁半挂子树 + 删输入文件，回「重启后生效」 | 卡住的插件不能把请求永远挂住；残渣会让下次组装再炸 |
| 卸载（`/remove` 一个热挂载过的包） | `hotUnmount`，有界等待 | teardown 没 settle ⇒ **报 `false`**，不谎报已卸掉 |

**解析锚点（易错点，实测过）**：`Include` 的 `import()` 收到**裸名**时，会对着 **loader 自己的位置**
（宿主闭包里的 `cordis-plugin-loader`）解析，那条父目录链永远走不到 `<profile>/node_modules`。所以行里的
`name` 一律先解析成**绝对 `file://` URL**（对着包实际装进去的那个 profile）。三条解析路径按序尝试，
且**每条失败的原始错误都保留**（只回一句「宿主不支持」无法指向任何可修的东西）：

1. `import(spec)` —— 实测可行（内核注册了解析钩子）；
2. `ctx.loader.internal.import(spec, ctx.baseUrl, {})` —— 实测可行。**锚点必须是 `ctx.baseUrl`**
   （= profile 目录）：传 `undefined` 会让宿主从仓库根解析并得到 `ERR_MODULE_NOT_FOUND`；
3. `createRequire(<profile>/package.json).resolve(spec)` —— 兜底。

对应的 `/status` 字段 `hotMounts`（字符串数组，本进程热挂载着的包名）供客户端把「已装好、正在跑」
与「等重启」分开显示；水合待重启横幅时也会按它滤一道，免得两半版本不一致时横幅说假话。

回归：`verify/hot-mount.test.mjs`（34）、`verify/hot-mount-attempt.test.mjs`（22，判定胶水）、
`verify/hot-mount-client.test.mjs`（14，文案与横幅）；变异测试 24/24 被杀（`_verify/hot-mount-mutation.mjs`）；
真机实验 13/13（`_verify/probe-hot-mount.ps1`，在真宿主里挂上一个夹具插件并卸载）。

### 2.11 安装作业（v1.3.5）：`GET /plugin-market/install-jobs` · `POST /plugin-market/install-jobs/cancel`

**为什么有这一层**：宿主的 `installBundle(spec, { requestId })` 本来就是**发起式**的——
一进函数就把 `control` 登记进 `this.installs`（`dsh-plugin-manager/lib/index.js:2720`）
并返回 result promise，另有 `waitForInstall(requestId)` 取结果、`cancelInstall` 取消。
**异步能力宿主早就给了，是市场这一层把它 await 在 HTTP 请求里**：点一个插件要等 pnpm
跑完才回来，期间那次请求挂着；换个插件装，界面上只有一个「安装中」，且客户端 `busyKey`
只存一个 key，第二个按钮根本不转圈。

**并发安全吗**：安全。宿主的 `change()` 用 `withFileLock(<profile>/package.json, …)`
把整个安装过程（pnpm + 应用 + reload）包住，多个安装并发提交不会写坏 profile——
它们在**宿主侧排队**。所以队列解决的不是「防写坏」（宿主已经防了），而是两件事：
① HTTP 不再等 pnpm；② 状态可查（刷新页面、切页签后再回来，进度与结果都还在）。

**诚实边界（不许把「排队」说成「同时在装」）**：
- 队列同时只**推进**一个（`concurrency` 默认 1）。看起来像退回串行，但这正是宿主的行为——
  并发提交只会让它们在 `withFileLock` 外面排队，而排队的那几个**没有任何进度可言**
  （pnpm 根本没启动）。由我们这一侧排队，才能给每个作业一个诚实的 `queued`。
- 作业只活在**当前进程**内存里；宿主重启后全部消失。这是刻意的：重启后 pnpm 子进程
  已不归我们管，把旧作业说成「还在进行」是撒谎。客户端拿到「作业不存在」要说清。

`GET /install-jobs` → `{ ok:true, active:[job…], finished:[job…] }`
（`active` 未完成、按提交顺序；`finished` 已结束、新→旧）。

作业形状（**只有这些字段**，客户端可依赖）：

```json
{ "id": "uuid", "key": "AnonyJcy/dsh-j-space", "name": "…", "label": "…",
  "spec": "@anonyjcy/dsh-j-space@1.2.3", "kind": "install",
  "state": "queued|running|succeeded|failed|cancelled",
  "queuedAt": "ISO", "startedAt": "ISO|null", "finishedAt": "ISO|null",
  "cancelRequested": false, "approvedBuilds": [],
  "result": { "…就是 §2.4 的响应体…" } , "error": null }
```

- `result` 只在 `succeeded` 时非空，内容**就是 §2.4 那份响应体**——客户端渲染路径不用改。
- `state` 是 **作业**状态，不是应用结果。`pendingBuilds` 非空时作业仍是 `succeeded`
  （runJob 跑完了），"还在等你批准" 是 `result.pendingBuilds` 的事——两者不能混。
- `cancelRequested:true` 不等于已取消：宿主可能回 `too-late`。

`POST /install-jobs/cancel` 请求 `{ "id": "uuid" }` → `{ ok:true, status, job }`：

| status | 含义 |
|---|---|
| `cancelled` | 排队中 → **立刻**取消，`runJob` 从未被调用；或宿主确认已中止 |
| `too-late` | 已进入应用阶段，停不下来。**如实回，不许假装取消** |
| `not-running` | 宿主那边已经没有这个 requestId |
| `already-finished` | 刚好装完（`ok:true`，不是错误——客户端把这条从队列拿掉即可） |

404 `job-not-found`（宿主可能重启过）；429 `too-jobs` 见下。

**上限与清理**：未完成作业上限 24（`MAX_ACTIVE_JOBS`，超出 `429 too-many-jobs`）；
已完成保留 30 分钟（`FINISHED_JOB_TTL_MS`）且最多 40 条。

**去重**：同一个包（按目录条目 id）已有未完成作业 ⇒ 返回**那一个**（`deduped:true`），
不排两次队；刚成功过且 **spec 完全一致** ⇒ `deduped:true, alreadyDone:true`
（不重跑一遍 pnpm）。spec 变了（=真的升级）则正常排队——升级不能被去重吞掉。

**客户端契约**：`POST /install { async:true }` → 立刻 202 → 轮询 `/install-jobs`
（前 10s 每 500ms，之后 1.5s，出错退到 3s）→ 终态后走**与同步路径完全相同**的收尾
（`handleInstallResult`：pendingBuilds 保留确认条 / restart 弹窗 / 批量 defer）。
挂载时拉一次 `/install-jobs` 并重新订阅 `active` 里的作业——**刷新页面不丢进度**。

### 2.5 `POST /plugin-market/remove`

请求 `{ "name": "@feiyang666/dsh-usage-plugin" }` → `pluginManager.removeBundle(name)`。

- `name === "deepseek-harness-market"` ⇒ `400 not-allowed`，`message`：市场不能卸载自己，请在终端执行 `dsh plugin --profile <profile> remove deepseek-harness-market`。
- 其余响应同 §2.4 的字段（`stage: "remove"`）。

### 2.6 `POST /plugin-market/toggle`

请求 `{ "name": "<bundle 名>", "enabled": true }` 或 `{ "id": "<entryId>", "enabled": true }`。

- 有 `name` 调 `pluginManager.setBundleEnabled(name, enabled)`；否则有 `id` 调 `setPluginEnabled(id, enabled)`；都没有 ⇒ `400 bad-request`。
- 响应 `{ "ok": true, "changed": true, "application": "applied", "enabled": true, "error": null, "warnings": [] }`。
- 宿主返回 `readOnlyReason` 时 ⇒ `400 not-allowed`，`message` 说明这条由宿主基础设施管理，不能在市场里开关。

**热开关（v1.2.0 第六轮实测澄清）**：`application: "applied"` 表示宿主**已经热应用**，
不需要重启。宿主侧 `setPluginEnabled` 自己就会写 profile 的 patch 文件
（`writePluginEnabled(this.profile.patchPath, …)`）再 `reload()` →
`reconcileProfilePatches(...)`，而 `dsh-base` bundle 常驻加载 `hmr` 服务。
**因此市场不自己写 `cordis.patch.yml`**——那既违反 §5「不落盘」，也是绕过宿主既有职责去改它的文件。
实测（scratch profile）：`POST /toggle` 回 `{"ok":true,"changed":true,"application":"applied",…}`。

**客户端必须处理另外两种可达结果**（它们都不是「已生效」）：

| `application` | 含义 | 客户端呈现 |
|---|---|---|
| `applied` | 已热生效 | 绿色「已启用/已停用 {name}」 |
| `restart-required` | 设置已写入，但**没有 HMR**，要重启才生效 | warn「…重启 DSH 后生效」，`applied: true` |
| `overridden` | 写进去了，但**更高优先级的覆盖层赢了**，状态没变 | warn「被覆盖层压住，实际没有启用/停用」，`applied: false` |
| `cancelled` | 取消 | info |
| `changed: false` | 什么都没改 | info「本次操作没有产生变更」 |

注意 `overridden` 在两处的 `applied` **有意不同**：安装路径问「包装上了吗」（装上了 → `true`），
开关路径问「状态真的切过去了吗」（被压住 → `false`）。两个问题不同，答案就该不同。

**开关 ↔ 重启的冲突（v1.2.0 第六轮，用户问「检查开关和重启是不是有冲突」）**：
两者**确实有一处真冲突**，但不是「写了同一个文件」，而是**粒度不一致**：

- 关卡持久化走 `setBundleEnabled` → `selectBundle`，写的是 **`package.json` 的 `dsh.profile.bundles`**；
  单插件开关走 `setPluginEnabled` → `writePluginEnabled`，写的是 **`cordis.patch.yml`**。
  两条都是 **文件级**写入，且宿主用 `writeFileAtomic`（先写临时文件再改名）——**写在半路不会留下半个文件**。
- 重启是**进程级**动作：宿主在 `RESTART_EXIT_DELAY_MS`(900ms) 后 `process.exit(0)`。

所以真正危险的是**在写操作进行中点重启**：进程会在写入落地前退出；而安装还牵着
**pnpm 子进程**（pnpm 子树可能比宿主活得久），重启后 profile 状态未知。
**规则**：写操作进行中（`job` 非空，或「一键更新」整轮 `batch.running`），
重启入口必须与更新按钮同一个口径 —— **禁用**，并在 tooltip 说明原因（`restart.busy`）。
两处都挡：横幅按钮 `disabled`，以及 `startRestart()` 本身（弹窗里的「立即重启」是另一个入口，
只挡按钮会留后门）。写操作结束后**必须恢复可点**（不能一禁到底）。

**实测确认「开关的状态能活过重启」**（`verify/repro-toggle-vs-restart.ps1`）：
热开关 `application:"applied"` → 杀掉宿主 → 重启同一 profile → `enabled` 仍是关着的。
持久化不靠内存，所以重启不会丢开关状态。**开关与重启本身不冲突，冲突只在「同时发生」。**

**为什么桌面版没有一键重启按钮（v1.2.0 第六轮，用户问「你桌面端为什么不做重启按钮」）**：
判据是 `isDesktopManagedHost()`（`ELECTRON_RUN_AS_NODE=1` **且** 有 IPC 通道）。三条独立理由：

1. **没有「请壳重启自己」的通道**。宿主→壳的 IPC 消息是**封闭白名单**，壳只认
   `ready` / `platform-session` / `shutdown-complete` / `fatal` 四种；其余一律
   `fail("invalid IPC event")` **并 SIGTERM 掉子进程**（`main.js:3698-3717`）。
   所以「礼貌地请求重启」连消息类型都不存在。
2. **宿主一退出，壳当致命故障处理，且不会自动拉回来**。`child.once("close")` 里
   `code !== 0` 与 `code === 0` **都**走 `fail(...)`（`main.js:3721-3728`），
   于是弹原生「启动失败」对话框。自动重启只发生在壳**自己的更新流程**里
   （`restoreHost` 分支），普通退出不走。
3. **那个对话框里有一颗破坏性按钮**：`[退出应用, 重启应用, 停用第三方插件]`，
   第三颗会 `disableAllPlugins()`——一键停用**所有**第三方插件（含市场自己）。

让用户在自己的应用里撞出「启动失败」框、还可能手滑停掉全部插件，比「请关掉窗口再打开」
糟得多。**真正合规的重启通道是壳自己的 `InstallAndRestart`**（它带任务收割与交接），
那是壳的职责，不该由插件越过它去猜。

**待重启提示必须记在宿主半（v1.2.0 第六轮）**：
客户端原来把「待重启」只存在页面 React state 里，注释还写着「刷新后没了就没了」——
但那是**磁盘上的事实**，不会因为刷新而消失，宿主仍在跑旧代码。
后果是用户更新完插件随手刷新 → 横幅消失 → 他以为已经生效（真实案例：用户更新
dsh-mobile 0.6.1→0.6.2 后问「是默认生效的吗」）。

修法：宿主半 `restartPending` 模块级记账 → `/status` 带 `pendingRestart` → 客户端挂载时水合。
**语义边界**（这是它成立的关键）：
- 进程内的模块级变量，宿主**真重启**时自然清空 —— 恰好就是正确语义，不需要落盘或过期逻辑；
- 只记宿主明说 `restart-required` / `requiresRestart` 的结果，`applied`（已热生效）**不记**；
- 上限 32 条；
- 水合**不弹窗**（刷新不该突然跳出「立即重启/稍后重启」，横幅常驻已足够），
  且不许把进行中的 `restarting` 退回 `idle`；宿主说没有待重启项时**什么都不做**，
  而不是把已有的清掉（避免假阴性）；
- **v1.3.0 起再加一条**：`hotMounted: true`（热挂载成功，§2.4.1）的结果**不进** `pendingRestart`，
  水合时也按 `/status` 的 `hotMounts` 再滤一道——一个已经在跑的插件不该让横幅亮起「还有 1 项变更需重启」。
  两半版本不一致（旧宿主半 + 新客户端）时这道过滤仍然成立。

### 2.7 `POST /plugin-market/refresh`

强制丢弃目录缓存并重新抓取。

响应 `{ "ok": true, "count": 4412, "fetchedAt": "…", "source": "…" }`，失败时 `502 catalog-unavailable` / `504 catalog-timeout`（保留旧缓存并置 `stale: true`）。

### 2.8 `GET /plugin-market/self-update`

市场**自身**的更新检查（只读，但会打一次网络；结果缓存 10 分钟）。

查询参数：`force=1` 绕过缓存（其它取值按 §1 视为参数错误）。

响应：

```json
{
  "ok": true,
  "selfUpdate": {
    "current": "1.0.2", "latest": "1.1.0", "latestTag": "v1.1.0",
    "versionCode": 10100, "build": "+15.abc1234", "releasedAt": "2026-10-04T…",
    "updateAvailable": true, "installable": true,
    "channel": "jsdelivr-tags",
    "url": "https://cdn.jsdelivr.net/gh/Winnie-0721/dsh-plugin-market@v1.1.0/releases/deepseek-harness-market-1.1.0.tgz",
    "sha256": "…64 位十六进制…", "bytes": 309082,
    "checkedAt": "2026-10-04T…"
  }
}
```

- `updateAvailable` 只在 `latest` **严格高于** `current`（同一套 `MAJOR.MINOR.PATCH` 比大小，不认预发布号）时为 `true`；相等或更低一律 `false`。
- `installable` = 有更新 **且** 拿到了可校验的产物（`url` + `sha256` 都在）；假时客户端不出「更新到 x.y.z」，只提示。
- `channel` 是最终采纳的那个源 id：`github-release` → `jsdelivr-tags` → `jsdelivr-index` → `tag-probe`（顺序即优先级：最权威/最新鲜的排前面）。
  第一源是 GitHub Releases API（权威且最新，代价是匿名 60 次/小时/IP）；被限流返回 403 时**只是这个源失败**，不影响结论。
- **每个源的「成功」定义**：`github-release` 自带附件元数据（`digest`/`size`）时**当场组装条目**、不查清单；
  其余源必须「给出候选版本」且「拿得到那一版的 `releases/index.json`」都成功才算成功，
  任何一个源半残都要继续问下一个（实测：刚推完标签时 Data API 的版本列表还是旧的，
  而旧标签没有 `releases/` 目录 → 清单 404）。有一个明确高于 `current` 的答案就早退出；
  没有更新时问完全部源、取**最高**那一个（不同源的 CDN 缓存新鲜度不一致，取最高才不会漏更新）。
- **`releases/` 目录自 v1.1.6 起已从仓库移除**（打包产物只挂 GitHub Release 附件）：新版本的第 1 源
  由附件 `digest` 直接给出 `sha256`；第 2/3 源与 `tag-probe` 对新版本会 404 并如实记进 `diagnostic`，
  仍能照常服务 ≤v1.1.5 的老标签。
- **`tag-probe`：列表源全都滞后时的有界兜底**。实测 Data API 的版本列表数小时不更新、
  `@main` 的清单被缓存 12 小时，而**任意标签是按需取的**——刚推完 `@v<tag>/…` 立刻 200。
  所以列表都说「没有更高版本」时，按 `MAJOR.MINOR.PATCH` 的常规递进探三个候选标签
  （下一个补丁 / 下一个次版本 / 下一个主版本），命中即说明确实有新版本，且那一版的清单就在同一标签里。
  最多 3 次请求，失败当没有。
- 三个源都失败 ⇒ `502 self-update-unavailable`，`diagnostic` 里按顺序列出每个源（含探测）各自的失败原因。
- **本机版本必须可解析**（v1.1.6）：`current` 不是严格三段数字（如合法 npm 预发布号 `1.1.5-rc.1`）时
  如实返回 `self-update-unavailable`，**不得**把「无法比较」当成「已是最新」。`isNewer` 因此返回
  `true | false | null`（null = 无法比较），调用方必须显式区分。
- **「知道有新版但验不了」也必须报不可用**（v1.1.6）：某个源给出了更高的版本号却拿不到那一版的清单
  （附件缺 `digest` → 回落到 v1.1.6 起已下线的 `releases/index.json`）时，手里那份更旧的候选
  **不得**把结果盖成「已是最新」；此时返回 `self-update-unavailable` 并说明是哪个版本验不了。
  这条与上一条共同保证首页/面板**绝不谎称「已是最新」**。
- 标签名过 `isUsableTag` 校验（含孤立代理项的标签会被换成规范的 `v<version>`）：`\S+` 能放行
  孤立代理项，但它在 `encodeURIComponent` 里会抛 `URIError`，从单源坏数据变成 500 internal。
- `tarball` 也一并返回：下载时会用它构造另外两条路的地址（见 §2.9）。

#### 2.8.1 GitHub 多线路容错（v1.3.0）

上面每一个源、以及 §2.9 的产物下载，都**不再直连单一地址**：GitHub 的几条通道各自独立地会挂，
而且挂法不同。本机实测（2026-10-14，同一分钟内，`_verify/routes-live2.mjs` / `asset-routes.mjs`）：

| 现象 | 实测 |
| --- | --- |
| `raw.githubusercontent.com` | 同一批 4 个文件连续 `UND_ERR_CONNECT_TIMEOUT`；第 5 个文件 256ms 200（**时通时断**） |
| `api.github.com` | 先 403（匿名限流 60 次/小时/IP），二十分钟后再测 200 |
| `cdn.jsdelivr.net` | `ECONNRESET`；同一刻 `fastly.` / `testingcf.` 两个镜像 200 |
| `ghproxy.net` → `api.github.com` | **403**（它拒这个服务）；→ Release 附件却 200 |
| `gh-proxy.com` / `gh-proxy.org` → `api.github.com` | 200，`tag_name` 与 `digest` 都正确 |
| 直连 `github.com` 附件 | 10.5s 超时 |
| 四个加速前缀取同一个附件 | 全部 200，sha256 与 GitHub 报的 `digest` **逐字节一致** |

改装前跑一次真实 `check()`：**12.4s → `self-update-unavailable`，四个源一个都没成**。
（`_verify/baseline-selfupdate.mjs`；改装后同一个探针 → `ok:true, channel=github-release`。）

`plugin-market/lib/github-routes.js` 做四件事，每件对应上表里一种挂法：

1. **每类服务一组候选线路**，逐个试到成功。`null` 表示直连且永远排在候选里——
   任何前缀整体下线时，最多是一次慢请求，而不是一次故障。
2. **记住本轮验证通过的线路**（按服务记），下次把它提到最前。
   收益是省掉重复的超时等待，**具体省多少取决于当时哪条线路活着**：实测连跑三轮
   `check()` 5.8s / 7.1s / 8.4s，同进程内第二次 2.5s / 9.7s / 3.1s。
   所以不要把某个最快值当承诺——可以承诺的是「每次都成功」与「最坏耗时不比改装前差」
   （预算默认等于单次超时，见下）。
3. **负缓存**：刚失败过的线路在本轮里排到最后（不是删掉）。
   只记「线路级」故障——**404 不算**，因为那说明线路是通的、只是这个路径没有内容，
   同一线路上的别的地址完全可能存在；把 404 当线路故障会封掉一条好线路。
   例外：`cdn` 档的候选是 jsDelivr **同一份内容**的不同边缘域名，对不可变的标签内容
   一个说 404 别的也不会有，所以遇到 404 就停、不再问其余镜像（这条同时把既有回归
   「标签探测有界」的请求数从 12 次压回 3 次）。
4. **载荷校验**：公共加速服务在上游失败时常回一个**自己的 HTML 错误页 + 200**。
   只看 `response.ok` 会把这条线路记成"可用"并写进赢家，之后每次请求都先撞它——
   故障被固化成默认路径。所以 `json` 载荷必须是合法 JSON 且不是 HTML，
   `download` 载荷由 §2.9 的 sha256 负责。

另外两条：

- **线路有两种形状，不能混为一谈**：公共加速服务是**前缀**（`{prefix}/{完整URL}`）；
  jsDelivr 的三个域名是**互替主机**（换 host、保留 path）。拼错那种会得到 404，
  看起来像"内容不存在"而不是"线路不对"。`routeUrl()` 是唯一的落点，
  `serviceForUrl()` 按目标主机决定用哪张表（下载循环里混着 jsDelivr 与 GitHub 地址）。
- **总预算是硬上界**：`totalBudgetMs` 缺省等于单条线路超时（所以多线路**不让失败变慢**），
  并按剩余候选**平摊**——不平摊的话第一条坏线路会把预算吃光，后两条连试的机会都没有，
  那等于没做多线路。平摊后仍会再夹一次 `Math.min(…, remaining)`：下限
  （`MIN_ROUTE_MS`）只保证 TCP 握手够用，**不许**突破总预算。
  （早先把下限写成 `Math.max(1_000, …)`，实测 1200ms 的预算跑了 2032ms——
  总预算就不再是上界，只是句建议。）

**逃生通道**：环境变量 `DSHM_GITHUB_PROXY` 给一个持久的 HTTPS 前缀（与 `DSHM_REGISTRY_URL` 同风格）。
它**插到候选最前**而不是替换整张表——替换会「每遇到一次镜像故障就只买一次尝试」，
用户填的前缀一旦挂了，剩下本来实测可用的链也一起没了。直连永远不删。
前缀必须过 `normalizeGithubProxy`：只收 https、不带上游凭据、不带 query/fragment
（公共前缀会把完整目标 URL 拼在路径上，query 会破坏那个边界）。

**安全边界（不许放宽）**：多线路只服务**匿名读**（版本清单、原始文件、Release 附件）。
市场没有任何一处把 token 交给它；认证请求永远走规范地址，参考实现对此的表述同样明确
（「bearer tokens are never sent to a public GitHub acceleration service」）。
GitHub 源码归档也只走规范 codeload 地址，让 pnpm 的完整性策略继续生效。

**关于 npm 源的一个否定结论（实测）**：本包在 npm 上是有的（`registry.npmjs.org` 1.2.0，
`npmmirror` 1.1.6），元数据 87–1427ms 且**不限流**，看起来是个理想的免限流元数据源。
但实测**npm 上的 tarball 与 GitHub Release 附件不是同一份字节**
（189369B vs 190314B，sha256 不同）——所以它**不能**用来喂 §2.9 的信任链
（那会要求把两个不同的产物当成同一份来校验）。这条记在这里，是为了下次有人
看到「npm 又快又不限流」时不必再试一遍。

### 2.9 `POST /plugin-market/self-update`

应用自更新：查 npm 公开 registry 的最新版本 → 交给官方 `pluginManager.updateBundle(MARKET_PACKAGE, latest, { requestId, approvedBuilds? })` 安装。

请求体：`{}` 或 `{ "approvedBuilds": ["esbuild"] }`（构建脚本批准名单，透传给 `updateBundle`）。要求来源判定通过（§1）。

响应（更新成功且待重启）：`{ "ok": true, "application": "restart-required", "from": "1.4.3", "to": "1.4.4", "requiresRestart": true, "updated": true, "restored": false, "pendingRestart": …, "pendingBuilds": [], "tarball": null, "bytes": null, "warnings": [] }`。

- **版本源与安装源同源**：`GET /self-update` 优先读 npm registry 的 `dist-tags`（`/latest`），以它作为权威版本（npm 不可达时才回落 GitHub Releases / jsDelivr 供检查展示）。这样 GitHub Release 已建但 npm `stage publish` 尚未人工批准时，界面不会亮出装不上的「更新」。
- `requiresRestart` 只在宿主返回 `application === "restart-required"` 时为 `true`（宿主热生效为 `applied` 时是 `false`），**不再硬编码 `true`**。
- 已是最新时返回 `{ "ok": true, "application": "up-to-date", … }`，**不调用安装**。
- 失败回装（N5.3）：更新失败但官方 `restore` 成功时返回 HTTP 200 `{ "ok": false, "application": "failed", "updated": false, "restored": true, "restoreFailed"?: true, "error": … }`——**回装成功不是更新成功**，客户端必须显示「更新未生效，已自动回装旧版本」；回装也失败时 `restoreFailed: true`，提示用 `dsh plugin add` 恢复。
- 构建脚本待批准：`pendingBuilds` 非空时 `ok: true`（与 `sendChangeResult` 同一规则），客户端弹批准条，批准后带 `approvedBuilds` 重新 `POST`。
- 其它失败码（`502`）：`self-update-unavailable`（版本号不可解析或检查源全挂）、`manager-unavailable`（宿主没有 `pluginManager.updateBundle`，**不再退回本地 tgz 下载安装**）、`install-failed` / 宿主 `ManagementFailure` 的 `code`（`operation-error` 等，带 `error.diagnostic`）。

**信任链**：完整性由 pnpm 安装 npm 包时的 SRI（`integrity` / sha512）与 lockfile 校验保证；更新前的版本与兼容性预检、精确版本写入、失败回装旧版均由宿主官方 `updateBundle` 完成。本地只清理历史残留的 `.tgz` / `.part` 下载文件，不下载未校验的产物。

### 2.10 `POST /plugin-market/restart`

一键重启：把「重启 DSH」从一句提示变成真动作（detached wait-and-relaunch，v1.1.6 起）。

**能力探测**：`GET /status` 带 `restart: { available: boolean, reachable: boolean, reason: string|null }`。
`available:false` 表示**当前环境里一键重启不可能成功**，客户端必须**不显示重启按钮、不弹重启询问窗**，
改为告诉用户在监管它的那个入口里重启。判定与 `POST /restart` 用的是同一个函数，两处不会漂移。

- `reason`：`"desktop"` / `"systemd"` / `"inspector"` / `"disabled"` / `null`。**原因不同则下一步不同**
  （关窗重开 / `systemctl restart` / 断开调试器 / 改 `allowRestart`），所以客户端的说明文案按它分四条
  （`restart.manualBody.<reason>`）。合成一句会让用户去试一个不可能成功的办法——systemd 下让人
  「关掉窗口再打开」是毫无意义的（没有窗口）。
- `reachable`：**同一页面发出的重启请求能不能过围墙**的预测，由 `/status` 这个请求本身算出来
  （回环对端、无转发痕、Host 是回环权威）。`available:true` 但 `reachable:false`（例如经过反向代理）时
  客户端也**不该给按钮**——点了必然 403。它只是预测、不是授权：POST 那条路仍然跑完整判定。
  预测**刻意不含 Origin**：同源 GET 本就不带 Origin，把它写进预测会让所有正常请求都显示"不可重启"。

**按需重启的判定（v1.3.0，实现见 `lib/restart-policy.js`）**——三种监管者 + 一个显式开关：
| 情况 | 判定 | 为什么 |
| --- | --- | --- |
| 调试器附着（`--inspect`） | **拒绝**，且 `allowRestart: true` **也不能覆盖** | 运行时闸门：调试结束就该自动恢复，写进配置会让开关在调试器断开后仍停在关闭态。与 systemd 不同，不存在"从市场界面杀掉一个被调试的宿主"的合理部署形态 |
| `config.allowRestart` 显式给了 | **直接用它的值** | 用户对自己部署有陈述权（已配 `KillMode=process`、或外面套了能活下来的 wrapper） |
| 桌面壳（Electron） | 拒绝 | 壳持单实例锁，替代进程被挡下后静默退出（见下） |
| systemd | 拒绝 | 默认 `KillMode=control-group` 会连助手一起清掉，服务被杀后不会自己回来 |
| 其余 | 允许 | 终端 `dsh web` 等 |

- **systemd 的判定要两个信号，缺一不可**：`INVOCATION_ID` / `JOURNAL_STREAM` **是继承的**——
  一个 unit 的所有后代都带着它，Linux 上普通桌面终端（shell 源自某个 user session unit）
  与 CI runner 都有。只看它会关掉大量"重启其实没问题"的宿主，那是比要修的 bug 更坏的 bug。
  第二个信号是**父进程**：`ppid === 1`（system unit）**或**父进程 `comm` 是 `systemd`
  （user unit 的主进程父进程是普通 PID，只判 `ppid===1` 会把 user unit 判成"没人管"，
  然后一键重启真的把服务永久杀掉）。`/proc` 只在 Linux 有，而 systemd 也只在 Linux，范围正好对齐；
  读不到就如实返回"不是"。
- **pm2 与 launchd 故意不识别**：pm2 的 `pm_id` 同样被继承而它的 God daemon 不是 PID 1，
  没有第二个信号能区分"是 pm2 的服务"与"只是 pm2 的后代"；launchd 连标记都没有。
  猜一个就会把上面那个假阳性重新引入。这两种部署要用显式的 `allowRestart: false`——
  自动识别是**安全网**，不是那个选项的替代品。
- `allowRestart` 必须写在 profile 的 **`config:` 里面**：loader 只把那一个子对象传给插件
  （cordis 的 `runtime.callback(ctx, this.config)`），写在 `name:` 旁边的顶层会被**静默忽略**。
  本插件声明了可选 `Config`（`allowRestart: true|false`、`installConcurrency: 1–4` 默认 1；宿主安装依赖 `@deepseek-ai/schemastery` 后生效，未安装依赖的源码环境则不导出 `Config`）。`allowRestart` 判定仍保留可选访问与类型守卫，兼容字符串/数组等异常输入
  （这条路径在 `/status` 第一跳上跑，抛出去等于市场打不开）。
- **一键重启的围墙比普通写操作更严**：`trustedRestartRequest` 要求**直连回环**
  （`127.0.0.1` / `::1` / `::ffff:127.0.0.1`）+ **无任何转发痕**（`Forwarded` /
  `X-Forwarded-For` / `X-Real-IP`）+ **Host 是回环权威** + Origin 与 Host 同权威。
  只有"对端是回环"不够：DNS rebinding 页面能让浏览器经由攻击者控制的域名打到 127.0.0.1，
  此时地址证明不了什么，而 `Host`/`Origin` 都写着攻击者的域名——`Host` 才是伪造不了的那一项。
  比较 Origin 与 Host 时按「主机名 + 有效端口」比、两边都去 IPv6 方括号，**不能**直接比
  `new URL(origin).host === host`：URL 会去掉默认端口（`http://127.0.0.1:80` 的 `.host` 是
  `127.0.0.1`），于是本机 80 端口上的用户会被自己的围墙拒掉（实测）。

请求体：`{}`（无字段）。要求来源判定通过（§1）。

响应（**先 spawn 助手、拿到 pid 才回 200**）：`{ "ok": true, "pid": 12345, "already": false, "delayMs": 900 }`。

- `already: true` = 同一次重启流程里的第二次请求：幂等返回，不再 spawn 第二个助手（双助手 = 双宿主）。
- `delayMs`：响应落地到进程退出的延迟（`RESTART_EXIT_DELAY_MS`）；客户端在这之后才开始探活。
- 生命周期（实现见 `lib/restart.js` + `lib/restart-helper.cjs`）：
  1. 端点 spawn 一个 **detached** 的等待助手（`ELECTRON_RUN_AS_NODE=1`，让它在桌面端也以 node 身份跑脚本）；
  2. 宿主延迟 `delayMs` 后 `process.exit(0)`；
  3. 助手每 300ms 轮询宿主 pid，**进程真的死掉才**用原 `execPath` + `argv` 拉起；有界等待 60s，到点没死就放弃——绝不无父拉起（双实例会撞单实例锁与端口）；
  4. 拉起前删除 `ELECTRON_RUN_AS_NODE`，且子进程必须 `detached`——Windows 上非 detached 的子进程会随创建者退出一起被带走（本仓库 `verify/restart-helper.test.mjs` 的探针实测：detached 活、非 detached 灭）。
     **注意这条删除的作用范围（v1.2.0 更正）**：它只对「以 node 身份重跑同一个入口」的场景正确。
     早先这里的注释写「否则桌面端会以 node 模式黑窗启动」，那个理由**是错的**——桌面端根本
     走不到这一步（见下一条）。
  5. **v1.3.0：助手复刻宿主的 `env` 与 `cwd`**（载荷里显式带上）。早先助手继承的是自己的环境，
     恰好等于宿主的环境（同一个父进程的孩子），所以一直没暴露；但 `cwd` 一直被换成**插件目录**——
     而 DSH 的 profile 解析与相对路径配置都依赖它，那是启动形状的一部分。
     顺序不能反：先按 `payload.env` 恢复、**再**删 `ELECTRON_RUN_AS_NODE`，
     否则载荷里本来就带着它时等于没删。
- **桌面壳管理的宿主必须拒绝（v1.2.0，HIGH）**。真实拓扑（活动进程表 + `app.asar/lib/main.js`）：
  `DeepSeek Harness.exe`（GUI 主进程，持 Electron 单实例锁）← 宿主是它的子进程，由
  `spawn(node, ['--expose-internals', entry, …], { stdio: […, 'ipc'], env: desktopNodeEnvironment(...) })`
  拉起，环境里带 `ELECTRON_RUN_AS_NODE=1`。
  助手拿到的是**宿主**的 `execPath`/`argv`，删掉该变量后拉起同一个 exe = **启动 GUI**：新进程执行
  `claimDesktopSingleInstance()` → `requestSingleInstanceLock()` 失败（GUI 主进程还持锁）→
  立刻 `application.quit()`（实测 exit=0、无输出、231–391ms）。结果是**宿主已退出、替代品也死了，
  整个应用什么都不剩**（壳随后弹致命对话框）。
  判定用「`ELECTRON_RUN_AS_NODE=1` **且** 有 IPC 通道（`process.connected` + `process.send`）」
  两个信号（终端 `dsh web` 的宿主没有 IPC 通道，不能被误伤），命中则 `/status` 报 `available:false`、
  `POST /restart` 回 `409 restart-unsupported` 且**不 spawn、不置 `requested`**。
  这是 v1.3.0 那张表里的 `reason: "desktop"` 一行。
- 客户端契约：探活必须先观察到 `/status` **失败一次**（证明旧进程死了），之后恢复成功才 `location.reload()`——没有这道闸，旧进程还没退出时的 200 会被误判成新进程。60s 等不到就如实提示手动刷新，不假装成功。
- 失败：`500 restart-failed`（助手没起来，宿主**没有**退出，可以原地重试）；
  `409 restart-unsupported`（环境不支持，**不是**失败，别重试——重试也只会失败）。
- **顺序要求（v1.1.6）**：`setTimeout(process.exit)` 必须排在 `sendJson` **之前**。响应写失败
  （客户端切走、代理断开、socket 关闭）时 `sendJson` 抛错并被外层 handler 吞掉，若退出还没安排，
  而 `restart.js` 已置 `requested`，之后每次点击都回 `already:true` 并跳过安排——
  **「重启 DSH」在该进程的余生里永久失效**。
- 助手 spawn 后必须**立刻**挂 `child.on('error')`，且在任何提早 `return` 之前：spawn 失败
  （ENOENT，如可执行文件被自更新换掉）是**异步**事件、`child.pid` 只是 `undefined`、spawn 本身
  不抛错；未处理的 `'error'` 会直接终止宿主进程（用户看到 500 之后进程就没了）。
- 如实的代价：正在流式输出的回复会被截断；重启后的进程由 detached 方式拉起，**终端 Ctrl+C 打不到它**（结束它用 DSH 自己的退出方式或 `taskkill`）。两条都写在按钮 tooltip 与 `docs/RELEASING.md` §5 里。

## 3. 目录抓取策略（host）

源的选择顺序（每个源只尝试一次，源列表本身就是重试）：

1. `DSHM_REGISTRY_URL` 非空 → **只**用该 URL 一个源（用户指定自己的目录时不允许悄悄回退到我们的源）。
   若该地址**看起来是分片清单**（路径以 `/catalog.json` 结尾），走分片路径；否则按单片 `plugins.json` 处理。
2. 否则按顺序：**分片源** `https://awesome-dsh-plugin.com/catalog.json` → `https://registry.npmmirror.com` 上的 npm 包 `dsh-plugin-catalog` → `https://registry.npmjs.org` 上的同一包 → 单片 `https://awesome-dsh-plugin.com/plugins.json`。
   - npm 候选注册表在 `DSHM_NPM_MIRROR` 非空时只取该值。
   - 理由（实测）：本机直连时官方源 25s 超时或 35s 才通；npmmirror 的包元数据 97ms、tarball（1.21MB gzip）下载 + 解压 291ms。这与 dsh-market 自己的区域路由一致。
   - 分片源排第一的理由：它是同一份目录的**更小传输形态**（单片 2 MiB × 24 对 12.9 MiB 单体），弱网下前者能成、后者超时；且清单带每片 sha256，可做增量。**它 404 时按 `no-manifest` 失败并继续下一个源**，所以上游还没跑发布脚本时行为与以前完全一致（v1.3.4 实测：分片 404 → 回退 npm → 2.1s 取到 10,365 条）。

单个源的做法：

- **分片源**（v1.3.4 起，format 2）：`GET <base>/catalog.json`（32 KiB 上限）→ 校验清单 → **有界并发**（6）拉 `<base>/shards/<id>.<part>.json`（每片 8 MiB 上限、20s 超时）→ 每片先验 sha256 再解析 → 按清单顺序拼装 → 核对总条数。详见 §3.10。
- **URL 源**：`GET <url>`，超时 30s，校验响应必须是 JSON 对象、`plugins` 为数组、`count` 为数字；拒绝 HTML（含 `<html`）或非 JSON 正文。
- **npm 源**：`GET <registry>/dsh-plugin-catalog/latest`（15s）→ 读 `version` / `dist.tarball` / `dist.integrity`；`GET dist.tarball`（30s）→ gzip 字节；`dist.integrity` **必填**（v1.1.6 起）——元数据本身也来自网络，只信「元数据说没问题」等于没校验，缺字段即整源失败并退到下一个源；不匹配即该源失败。解压**边解边扫、读到 `package/plugins.json` 即停**（`readTarballEntry`，v1.3.2 起；理由见下条），**`trimStart()` 后再 `JSON.parse`**（包内文件可能带 UTF-8 BOM；URL 那条路走 `response.text()` 已被 fetch 规范自动剥掉，只有这里需要显式处理），再做同样的 JSON 结构校验。
- **内容校验交叉核对条数**（v1.1.6；v1.2.0 补漏）：除「对象 + `plugins` 数组 + `count` 数字」外，
  还要求 `count` 是 **≥0 的整数**，且 `plugins.length` 与该 `count` 相差不超过容差
  （`count>0` 而 `plugins` 为空一律拒绝）。否则结构合法但被截断/清空的正文会以
  `stale:false` 覆盖好缓存——市场整个变空、分类消失，且不显示过期横幅，
  看起来像「真的一共 0 个插件」。
  **`count` 的整数/非负判断必须放在条数核对之前**：那条核对是 `declared > 0 && actual === 0`，
  只挡得住正数，`{count:-1, plugins:[]}` 会让它不成立而直接放行；小数也躲得过 5 条容差
  （`{count:1.5, plugins:[{}]}`）。合法的 `count:0` 空目录仍然放行。
- **npm 源解压必须有输出上限**（v1.2.0）：`gunzipSync` 默认不限长，而 `dist.integrity` 来自
  **同一份元数据**，挡不住「自洽地声明 255 KiB 压缩 / 256 MB 解压」的炸弹；解压又是**同步**
  跑在宿主事件循环上，再大就 OOM 掉整个进程。按 `maxOutputLength = MAX_TARBALL_BYTES` 限制。
- **两个上限必须分开，别再把它们混成一个**（v1.3.2 起，2026-11-10）：
  - `MAX_CATALOG_PAYLOAD_BYTES`（64 MiB）＝**目录载荷自己**能有多大。URL 源与 npm 源读的是
    同一份 `plugins.json`，所以 `catalog.js` 的 `MAX_CATALOG_JSON_BYTES` 直接引用它，
    不另立一套。这是「市场能不能用」的判据。
  - `MAX_TARBALL_BYTES`（96 MiB）＝**解压预算**，只做炸弹防护，量化「一次解压最多放出多少
    字节」。它必须 ≥ 载荷上限（目标条目最大就到载荷上限）。
  - **历史教训**：把「整包解压总长」当成判据，等于让上游**我们从不读的文件**
    （`package/index.json`）决定市场能不能打开。10-18 越界后靠 8→16 MiB 抬数解决，
    三周后 11-10 再次被顶穿（解压总量 16.14 MiB），三个源全灭。所以**判据改成目标条目**，
    tarball 侧的数字退回去只做炸弹防护。
  - **读取方式跟着一起改**：`readTarballEntry` = `Readable.from(256 KiB 分片).pipe(createGunzip())`
    + 增量 USTAR 扫描，**读到目标条目就 `break`**——后面的字节根本不解压、不分配。
    实测：目标在前、尾部 40 MiB 垃圾时，8 MiB 预算也能成功取到；目标在预算之外时
    仍然是 `too-large`（炸弹防护没被削弱）。`fileFromTarball`（同步整包）保留给
    **已知的小产物**（自更新 tarball 0.18 MiB），目录那条 13 MiB+ 的路不再用它。
- **所有外部响应都有硬性字节上限**（审查 TASK-01 第一步；`lib/http-body.js` 的 `readBoundedBody`）：
  超时限制的是**时间**不是**字节数**，坏源在超时前持续喂数据就能把任意大的正文吸进常驻进程；
  上面那条 gzip 上限只管**解压后**，管不到压缩字节在 `arrayBuffer()` 阶段的分配。
  三条语义：**Content-Length 只用于提前拒绝、绝不被信任**（可能缺失/撒谎 ⇒ 实际读取字节必须计数，
  超限就**停**）；**停止后取消剩余正文**（不取消则连接挂到超时）；**超限 = 该源失败**
  （`kind:'too-large'`、进 attempts、继续下一个源），绝不把超限正文当成空目录。
  上限按真实测量定，并留可解释的余量（2026-11-10 复测）：
  | 载荷 | 实测 | 上限 | 余量 |
  |---|---|---|---|
  | 目录 JSON（`plugins.json`，两条源共用） | **12.30 MiB**（9,714 条，+0.25 MiB/天） | **64 MiB** | ~5.2×（约 7 个月） |
  | npm packument | ~259 KB（全量 127 个版本） | **2 MiB** | ~8× |
  | npm tarball（压缩） | **4.13 MiB**（gzip，+0.09 MiB/天） | **16 MiB** | ~4 个月 |
  | npm tarball（解压预算） | 16.14 MiB（含 4.01 MiB 我们不读的 `index.json`） | **96 MiB** | 载荷 64 MiB + 32 MiB |
  | GitHub 线路 JSON/文本 | 2.8–53 KB | **4 MiB** | ~80× |
  | GitHub 线路二进制 | 0.18 MiB | **32 MiB** | ~180× |
  兼容理由：上限必须**大于现值且大于其增长**，又必须**小到不可能 OOM**。
  `readBoundedBody` 的降级分支（无 `.body` 流的响应替身）只能拒收、防不住分配——
  真实宿主走流式主分支。
  **2026-10-18 越界事故（已修）**：上游在同一 tar 里新增 `package/index.json`（2,320,845 B，
  我们从不读），解压总量 7.21 MiB → 9.53 MiB 顶穿当时的 8 MiB 上限；压缩侧允许 16 MiB
  而解压侧只准 8 MiB 本身就不自洽。三个源依次失败（两个 npm 报 `Cannot create a Buffer
  larger than 8388608 bytes`，官方 URL 实测 10.9 KB/s、30s 内取不完 7.2 MB），市场整体
  502 `catalog-unavailable`。上调到 16 MiB 后实测恢复（`count=5786`）。
  **2026-11-10 越界事故（本次）**：同一个 `index.json` 长到 4,014,133 B，`plugins.json`
  从 6.87 → 12.90 MiB，解压总量 **16,925,696 B（16.14 MiB）**顶穿 16 MiB，市场再次整体
  502（`Cannot create a Buffer larger than 16777216 bytes`）。修复见上一条——**不是再抬一个
  数，而是换判据 + 改流式**。实测恢复：npm 源 966 ms、`count=9714`、整条 `refresh()` 865 ms。
  **这条线的下一步**（不是现在做）：`plugins.json` 单体 12.9 MiB 且每天 +0.25 MiB，
  迟早要由**数据发布侧**分页/拆片（按分类或字母分片 + 清单），客户端按需取；
  继续抬 `MAX_CATALOG_PAYLOAD_BYTES` 只是把问题推给下一个季度。
- **npm tarball 的 URL 与每一跳重定向必须过闸**（审查 TASK-01 第二步；`validateRemoteTarget`）：
  `dist.tarball` 是**元数据里的字符串**，以前被直接 fetch 且 `redirect:'follow'` 盲从每一跳；
  被污染/恶意的镜像可让宿主去请求非预期目标（`file:`/`data:` 协议、带 userinfo 的 URL、
  重定向进 127.0.0.1:[端口] / 169.254.169.254 / 10.x / 192.168.x —— 宿主在用户机器上，
  这就是一张内网探测图）。现在**重定向改为手动逐跳**（上限 4 跳），每个将要发起请求的地址
  先验后请求，所以「危险目标没有被实际请求」是可证的（测试记录请求序列来证明）。
  规则必须在两端之间取平衡——只用白名单会弄坏正常源：
  - **与操作员配置的 registry 同源 ⇒ 放行**，即使是 http/回环：那是用户明确指名的镜像
    （私有 verdaccio），离线夹具也靠这条活着；
  - **异源目标 ⇒ 必须 https、无 userinfo、主机不是回环/私网/链路本地/CGNAT/多播/保留段、
    不是 `localhost`/云元数据主机名**；**不设域名白名单**——实测 npmmirror 会把 tarball
    `302` 到异源的 `cdn.npmmirror.com`（真实两跳，必须放行），公共 CDN 照常工作；
  - 进制绕过按整数 IPv4 归一后判（`2130706433` = 127.0.0.1）；`Location` 是相对路径时
    先基于当前跳解析再校验；`opaqueredirect` 或读不到 `Location` ⇒ 按该源失败，**不猜目标**；
  - 被跳过的那一跳正文必须 `cancel()`（手动重定向自带的面：不消费就挂连接）。
  `dist.integrity` 校验原样保留在取回字节之后——经合法重定向投毒的包照样被哈希拦下。
- **URL 源仍然 `redirect:'follow'`，这是有意的**（与上一条的区别在信任基础）：URL 源的地址是
  **操作员自己指定的**（`DSHM_REGISTRY_URL`）或仓库里的常量 `DEFAULT_SOURCE`——"跟着它给的重定向走"
  正是操作员授予的信任范围；而 npm 那条的 `dist.tarball` 是**远端数据里的字符串**，没人授权过它，
  所以才需要闸门。把两者混为一谈会弄坏正当用法（自有镜像把 plugins.json 301 到 CDN 是常态）。
- 全部源都失败：无缓存 → `502 catalog-unavailable`（超时导致时 `504 catalog-timeout`），文案说明尝试过哪些源，以及可以设 `DSHM_REGISTRY_URL` / `DSHM_NPM_MIRROR`；有缓存 → 200 + `stale: true`。

其它：

- 内存缓存：`{ source, updated, count, categories, plugins, fetchedAt, stale }`，TTL 10 分钟；并发抓取共用同一个 in-flight Promise。
- 失败后的短冷却只影响自动抓取节奏，不改变错误结果；`/refresh` 绕过冷却。
- `source` 是实际命中的源字符串：npm 源形如 `npm:dsh-plugin-catalog@<version> (registry.npmmirror.com)`，URL 源就是该 URL，分片源就是清单 URL。
- 只向源发送 GET，不带任何凭据；不写磁盘。

### 3.10 目录分片协议（format 2，v1.3.4 起）

**为什么存在**：`plugins.json` 单体 12.90 MiB、约 +0.25 MiB/天（2026-11-11 实测 9,714 条，
11-11 已 10,365 条）。v1.3.3 把解压改成流式、上限提到 64 MiB，那只是**买时间**——
单体 JSON 会撞上任何上限，而每次撞上都是「整个市场打不开」（10-18、11-10 两次都是这个形状）。
分片把「一次失败 = 全部失败」变成「一次失败 = 一个分类」，并让客户端**只取变化的片**。

**三个文件**（全部 UTF-8 JSON）：

```
catalog/catalog.json              清单：{ format:2, kind:"catalog-manifest", count, categories, updated, source, shards:[…] }
catalog/shards/<id>.<part>.json   分片：{ format:2, kind:"catalog-shard", id, part, count, plugins:[…] }
```

**为什么按分类切、不按名字首字母**：实测 9,714 条里 `dsh-*` 占 9.96 MiB / 11.04 MiB。
按首字母切会得到一个 9.96 MiB 的 `d.json`，等于没切。按分类切：23 个分类、最大片 2.19 MiB、
`ui` 1928 条是最大的一个——而且这个维度正是用户浏览时用的（分类 chips）。

| 常量 | 值 | 管什么 |
|---|---|---|
| `SHARD_FORMAT` | 2 | 与旧单片不兼容；不匹配即该源失败，**不猜** |
| `SHARD_TARGET_BYTES` | 2 MiB | 单片目标。实测切出 24 片、最大 2.00 MiB、清单 5.7 KB |
| `SHARD_MAX_BYTES` | 8 MiB | 单片硬上限：发布端**不许发**、消费端**拒收** |
| `SHARD_MAX_ITEMS` | 50,000 | 单片条数上限（真实最大 1,928），防放大 |
| `MAX_MANIFEST_BYTES` | 32 KiB | 清单响应上限（真实 5.7 KB） |
| `SHARD_CONCURRENCY` | 6 | 并发拉片数 |
| `SHARD_TIMEOUT_MS` | 20s | 单片超时（短于整目录 30s：一片拉不动就该尽快判失败） |

**消费端语义（五条，每条都有回归）**：

1. **全有或全无**。任何一片失败 = 整个分片源失败，**绝不返回部分目录**。少两个分类的目录
   看起来只是「插件变少了」，而它会以 `stale:false` 覆盖好缓存——与 §3 那条
   「超限不能冒充空目录」是同一条原则，只是规模变大。
2. **哈希先于解析**。每片先验 sha256（覆盖原始字节）与字节数，**再** `JSON.parse`。
   解析后再核内容与清单是否自洽（`id`/`part`/`count` 三项）。只验哈希挡不住「自洽的坏数据」，
   只核内容挡不住「截断/投毒」，两者必须都在。
3. **路径安全**。分片 id 只允许 `[a-z0-9_-]{1,64}` 且不是 `_`/`-`/`.`/`..`。id 会被拼进 URL，
   一个 `../` 就能把请求引到别处——远端数据不得决定路径形状。`shardPath()` 是唯一的路径生成处。
4. **清单先做「能不能按它发请求」的校验**：结构 + 每个 id/part 合法 + 不重复 + 片数上限 +
   **`count` 必须等于各片条数之和**。最后一条是「缺片」在**发请求之前**就能被发现的唯一判据。
5. **降级要干净**。清单 404 → `kind:'no-manifest'` → 源列表继续走到 npm / 单片 URL。
   实测（2026-11-11，上游还没发分片）：分片 404 → 回退 npm → **2.1s 取到 10,365 条**。

**发布端**：`scripts/build-catalog-shards.mjs`。读一份 `plugins.json`，写 `catalog/`：

```bash
node scripts/build-catalog-shards.mjs --in plugins.json --out catalog
node scripts/build-catalog-shards.mjs --out catalog --check      # CI：只验已有产物
```

发布端做三件消费端做不了的事：
- **写盘后读回来重验**。sha256 是按**字节**算的；内存里验一遍证明不了磁盘上的字节。
  序列化两次（算清单 / 写盘）中间的任何差异只有读回来重算才发现。
- **自检自己的清单**（调的就是消费端那个 `validateManifest`）。发布端发出自己都验不过的清单，
  是「两端漂移」最容易发生的形态。
- **清掉旧分片**。上一版多出来的片（分类消失、part 变少）留着会在静态站上变成
  「清单里没有、URL 可访问」的陈旧文件。

**发布端与消费端共用 `lib/catalog-shard.js` 一份定义**——两边各写一套就是下一次
「清单说 9714 条、客户端拼出 9000 条」的来源。

**已知的下一步（不是现在做）**：清单里的 `sha256` 让「只拉变化的分片」成为可能（客户端可缓存
旧片、按哈希比对），本版**还没做**这个缓存——每次刷新仍拉全部 24 片（11 MiB，实测 120–200ms）。
真做起来要落盘缓存 + 版本对账，收益在「每天刷一次」的使用频率下不明显，先不引入复杂度。

## 4. client 半契约

文件 `plugin-market/lib/client.js`，单文件、自包含：

```js
window.__ModuleLoader__.load({
  id: "deepseek-harness-market",
  factory: (require) => {
    var module = { exports: {} }; var exports = module.exports;
    var React = require("react"); var el = React.createElement;
    // …组件…
    exports.inject = ["slots", "layout", "locale"];
    exports.apply = function (ctx) { /* … */ };
    return module.exports;
  }
});
```

- 只用 `require("react")`（平台种子模块）与 `window.fetch`；不引第三方包，不引相对文件。
- 通过 `ctx.get(name)` 取服务，取不到要有降级：
  - `slots`（必需）：`slots.inject(key, () => slots.register(options, Component))`。
  - `layout`：`layout.selectPanel("plugin-market")`。
  - `locale`：`locale.getLocale().active`（`zh`/`en`）+ `locale.subscribe`。
- 注册两处：
  1. `ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'plugin-market' }, MarketPage))`
  2. `ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'plugin-market', order: 15, label: () => t('market.title') }, MarketEntry))`
- `MarketEntry` 收到框架 props（`wide`、`usePanelInfo` 等）：
  - 整行按钮：图标 + 文案「插件市场」；`wide === false` 时只留图标（56px 轨道）。
  - 点击调用 `layout.selectPanel('plugin-market')`；`layout` 不可用时按钮禁用并给出 tooltip。
  - 用 `props.usePanelInfo(info => info.activePanelId === 'plugin-market')` 做选中态；该 hook 不存在时按未选中渲染。
- `MarketPage` 只读 `plugin-market` 路由，不直接访问宿主服务：
  - 顶部：标题「插件市场」+ 版本号 + **一个按钮**：「刷新目录」（标题右侧的 `.dshpm-headerActions`）。
    原先的「更新插件」与「检查市场更新」按用户要求删掉了：前者由第三个页签取代，后者搬进「可更新」页页头，
    连同两者的反馈（忙碌态 spinner + `aria-busy` + 回执气泡）一起搬过去。
  - 「可更新」页页头右侧的**两个按钮（样式统一为 primary）**，v1.1.4 起左边是一颗**合并状态机**。
    **v1.2.0 用户第四轮改正**：主动作由**数据**决定，不再由「有没有手动点过检查」决定——
    **列表里有可更新插件（`bundles.length > 0`）时，首屏就是「一键更新（N）」**，不需要先点一次
    「检查更新」。理由是那一页打开时列表已把 N 条摆出来、页签角标也是 N，信息早就到手，
    再让用户去「检查」一件刚刚已经确认的事就是多余的一步（用户原话：
    「有更新时检查更新状态机应该为一键更新」）。
    `checkPhase`（`idle` / `checked`）继续保留，但**只用于「没有更新时」**区分文案：
    没检查过 →「检查更新」，检查过 →「重新检查」——不再参与主动作的判定
    （那个区分本身仍然有意义：没检查过不该谎称「已检查」，这条不放松）。
    点主动作：有更新 → 一键更新（按顺序逐个执行同一条安装接口、每条结果留在该行、
    跑完给一条汇总回执，卡在「要先批准构建脚本」上就暂停）；没更新 → 重读列表（带回执）。
    原页脚那颗独立的「重新检查」已合并进这颗按钮（`drawerFoot` 删除）。
    右边是「插件市场更新」（原「检查市场更新」改名，状态机：插件市场更新 / 检查中… / 更新到 x.y.z /
    重新检查——检查完没有新版本时不再显示「已是最新」，避免与插件的更新状态混淆）。逐条的「更新到 x.y.z」仍然保留。
  - 「可更新」页的数据来自 `/installed` 的 `updateAvailable`/`latest`（宿主已把目录 join 进去），
    因此不依赖发现页的目录请求是否完成；点页签会重读一次并给一条结果回执。
  - **自动检查规则**（v1.1.4，用户定的）：
    1. 每次启动 DSH（client 模块 `apply` 执行时）→ 立刻检查一次**市场本体**更新（`GET /self-update`，
       宿主侧 10 分钟缓存），结果写进模块级状态机——发现新版本时可更新页的按钮一打开就是
       「更新到 x.y.z」；**没更新则不改按钮**，首次进入仍是初始的「插件市场更新」
       （`runSelfCheck(onResult, manual)`：「再次检查」只属于用户手动点过的那次，自动检查
       不替用户把状态机按到「已检查过」——用户报过「第一次进入就是再次检查」）；
    2. 启动后**每 1 小时** → 检查一次**插件**更新（`GET /installed`，绕过 5 分钟计数 TTL），刷新侧边栏与
       页签角标；「多出新更新」且市场页开着时补一条回执（否则不打扰）。
    调度带 `schedulerStarted` 守卫（`apply` 可能被 HMR 调多次），定时器 `unref()`——否则 Node 下回归测试
    进程会被这个每小时的定时器拖住、永远不退出。
  - 侧边栏入口在 `updateAvailable` 计数 > 0 时渲染角标；计数由 `/installed` 结果驱动（模块级 5 分钟 TTL + 在途请求复用），入口与面板共享同一份。
  - 有更新时的提示：**悬浮回执气泡（Android toast 那种）**——`.dshpm-notice` 用 `position:fixed`
    贴视口底部居中（`left:0; right:0; margin:0 auto` 水平居中，`max-width:min(560px, 100vw-32px)`），
    **不占文档流**，出现或消失都不推动布局、也不必滚动才看得见。成功/信息类 4.6s 自动收起并带倒计时线；
    **收起有退场动画**：先翻 `data-open="false"` 沉下去（200ms，`NOTICE_CLOSE_MS`）再卸载，不是凭空消失；
    毛玻璃（`backdrop-filter`）+ 分层投影。警告/错误保留到手动关闭。
    标题上方**不再放**顶部进度条（截图反馈那条黑杠已删）：写操作的进行中状态由
    触发它的按钮（spinner + `aria-busy` + 禁用）与回执气泡表达。
  - 页签：`发现`（目录）/ `已安装` / `可更新`（带可更新计数角标，排在已安装右边；点它会切过去并带回执地重读）。
    页签栏与页面由两张注册表驱动（v1.1.6）：`MARKET_TABS`（`{ id, label, badge, onClick }`，数组顺序即页签顺序）
    与 `MARKET_PANES`（`id → 渲染函数`）；新增一个页面 = 各加一项，渲染循环不动。页签按钮带 `data-tab`，
    高度由 CSS 固定（`min-height:32px` + `inline-flex`），有没有角标都一样高。
  - **页面统一布局（v1.1.6，用户报「三个切换页面高度不对齐」）**：三页共用一层外壳 `.dshpm-page`
    （`display:flex; flex-direction:column; gap:12px; flex:1 0 auto`，带 `data-page` 与 `role="tabpanel"`）——
    页面级节距统一成一个单位 12px（外壳、`.dshpm-root`、各页内容容器一致；卡片/列表行**内部**仍是 8px），
    内容不足一屏时页面撑满剩余高度（几页等高），内容超长时仍由 `.dshpm-root` 自己滚动。
    `.dshpm-page` 的 `flex:1 0 auto` 覆盖 `.dshpm-root > *` 的 `0 0 auto`，收缩权仍为 0，
    所以不引入第二个滚动容器、任何区块都不会被压扁（§4 的自动最小尺寸约束不变）。
    可更新页作为整页时用 `.dshpm-updatesPage` 去掉卡片的内边距与边框（那 12px 内边距正是三页错位的根因），
    `.dshpm-updatesPanel` 基类保留以便别处复用这张卡片。
  - 发现页：搜索框（回车或 300ms 防抖）、分类 chips、排序下拉、卡片网格、分页（上一页/下一页 + 第 x/y 页）。
    **翻页会把列表滚回顶部（v1.3.0，用户要求）**：分页器长在列表**最底部**，点完「下一页」时用户
    正看着新页的**末尾**，最想看的第一条在屏幕外上方。所以翻页统一走一个 `goToPage`：改页码 +
    立刻把 `.dshpm-root` 的 `scrollTop` 归零（**瞬时**，不用平滑：内容马上整体换掉，这种时候放
    长距离动画容易显得打架；而右下角「回到顶部」按钮那条路保持平滑）。
    **只给翻页做，不给搜索/排序/分类做**——那些控件在**顶部**，能点到它们就说明人已经在顶部了，
    再滚一次是白做，还会把用户正在看的位置顶掉。
    这条有真浏览器断言（e2e `[16]`：滚到底点下一页 ⇒ `scrollTop` 526 → 0、页码第 1/195 → 第 2/195、
    列表头部回到视口内），并用变异测试证明断言**会红**（`_verify/pager-mutation.mjs`：3 被杀 / 0 存活 /
    1 无效——「顺序调换」那个实测无行为差异，是无效变异体而不是覆盖缺口）。
  - 卡片：名称 + 作者 + 描述（按界面语言）+ star/下载 + 版本 + 分类 + 「安装」/「已安装」/「更新」按钮 + 「详情」。
  - 「已安装」页：**结构上做不到的动作直接不渲染**（v1.3.0，用户要求「隐藏已安装下的开关或卸载不可以的项目」）。
    这里的关键是把两种"不能点"**严格分开**，因为正确处置是相反的：
    - **结构上做不到** ⇒ **不渲染**。四种情形：宿主给了 `readOnlyReason`
      （`management-required` / `unaddressable` / `not-removable`）、`reason` 查不到文案而 `readOnly:true`、
      `removable:false`、`market:true`（市场不能卸载自己）。渲染成永远点不动的灰按钮不是"保守"，
      而是在承诺一个永远不会发生的动作——用户会反复点、去猜为什么点不动。
    - **临时不可用**（写操作进行中、批量更新在跑、这一条正在处理）⇒ **保留控件、只禁用**。
      否则操作期间按钮时隐时现，用户会以为功能丢了，那比灰着更吓人。
    两条判据不同，**不能一起砍**：但注意 `removable:false` **两个动作都不能给**（见下条）。
    - **`removable:false` ⇒ 开关也一并锁住（v1.3.0 修）**。此前 `toggle` 只看 `readOnlyReason`
      （`toggle: !locked`），而 `remove` 还看 `removable`（`remove: !locked && !marketSelf && !notRemovable`）
      ——两条判据不同源，于是 `removable:false` 且 `readOnlyReason` 为空/查不到文案的包
      **卸载按钮不渲染、开关却照常可点**。点下去宿主回 `400 not-allowed`，界面上就是
      「这个操作被宿主拒绝」：一个永远不可能成功的控件。
      实测规模（真宿主 `/installed`，desktop profile，30 个 bundle）：`removable=false` 共 **22** 条，
      `readOnlyReason` 非空只有 **3** 条（`management-required`），剩下 **19** 条
      （`@deepseek-ai/dsh-headless`、`dsh-sdk-app`、`dsh-subagent-codex`、`dsh-acp-app`、
      `dsh-experimental-*` …）就是这一类。
      为什么 `removable:false` 能当独立判据（读了宿主实现，不是猜）：`selectBundle(name, enabled)` 对这类包
      **两个方向都没有可写目标**——禁用方向 `previous.includes(name)` 为 false（官方 bundle 由 base 间接引入，
      名字不在 profile 的 `dsh.profile.bundles` 里）会静默跳过；启用方向 `bundleManifest` 取不到就抛
      `ManagementFailure("not-bundle")`。宿主已经用 `removable:false` 表达了「这个包不归 profile 管」。
      这不违反 v1.2.0 那条约定：`locked` 的判据（`readOnlyReason` 查不到文案时**不要凭空锁住**）
      **一行没动**——`removable` 是宿主直接给的布尔值，不依赖任何文案。
    - **隐藏了动作就必须在同一行说明原因**：控件没了 tooltip 也没了，只留"东西不见了"是最难排查的状态。
    - 同理，详情里 `entryId` 缺失的条目开关也不渲染（`toggleEntry` 用 `entryId` 发请求，缺它就是**假开关**：
      能点、点了静默返回），改为用已有的 `installed.noEntryId` / `badge.disabled` / `badge.enabled` 报状态。
    - **整卡不渲染（v1.3.0 续）**：`shouldHideInstalledCard` —— **开关和卸载都做不到**时整张卡片也不画。
      于是 `removable:false` 的包现在**整卡隐藏**（用户选定的口径：做不到的动作就整卡藏掉，
      别留一个点不动的按钮）。只有还有一个动作能用的（`market:true` 但可停用）卡片才留着，
      否则会把一个**本来可用**的功能一起藏掉。三个配套约束：
      ① `readOnly === true`（宿主没有 pluginManager）时**绝不隐藏任何卡片**——那种情况下每个包
      都"不可操作"，字面执行会把整页藏空。这条豁免**是可测的**：`readOnly` 来自 `/status`
      （挂载时读一次），而 `/installed` 是**另一个请求**，所以"status 说没有管理器、列表仍回得来"
      是真实可构造的形状（本仓库 index.js 自己就写着「宿主服务可能比本插件晚注册」）。
      e2e `[18]` 用探针造出这个形状并量到：只读态渲染 **7 行**（正常态 5 行——托管与不可移除两个被藏）、
      开关 **0 个**（豁免只是"显示"，不是"解锁"）。
      > 我一度把这条豁免判成"防御性、不可达、变异体无效"——**那是因为我当时没给它场景**。
      > 补上 `[18]` 之后它立刻变成真缺口并被杀掉（5/5）。教训：**"测不到"必须区分
      > 「不存在」与「我没造出场景」**，否则会把一个真缺口写成"无效"而放过去。
      ② 摘要的数字**必须等于实际渲染的行数**——藏了卡片还写总数就是"数字在说谎"，
      差额用 `installed.hiddenCount` 写在明面上；
      ③ 全都被藏光时**不能回落到"没装插件"那个空状态**——那与"这页没有可操作的项"是两回事，
      用 `installed.allHidden.*` 分开说，并指向 `dsh plugin list`。
    真浏览器断言在 e2e `[17]`（含**反向对照**：普通包必须仍然有开关和卸载——只测"隐藏"的话，
    把按钮或整卡全删了也能全绿；`removable:false` 与宿主托管的两张卡片都必须**不渲染**）
    与 `[18]`（全局只读豁免）；
    变异测试 `_verify/installed-hide-mutation.mjs` **5/5 被杀**（含"摘要报总数"与"全局只读"两条）。
    单元级：`verify/installed-capabilities.test.mjs` **11 条**，把 `installedCapabilities` 与
    `shouldHideInstalledCard` 两个真函数抠出来执行（含「查不到文案时不凭空锁住」这条 v1.2.0 约定
    仍然成立的反向断言）。
  - 详情：可展开区域，显示完整描述、能力标签、仓库/目录页外链（`target="_blank" rel="noreferrer"`）。
  - 已安装页：bundle 行（名称、版本、启用开关、卸载按钮、有更新时「更新到 x.y.z」）。
  - 可更新页：与已安装页同一份 `/installed` 数据，只显示 `updateAvailable === true` 的条目；空态区分「全部都是最新」与「目录还没就绪」；页脚不再有独立按钮（「重新检查」已并入页头的状态机按钮）。三个页签互相切换时另一侧的内容卸载（同一时间只有一份在 DOM 里）。
  - 状态：加载中（骨架/转圈）、空结果（说明 + 建议）、失败（原因 + 重试 + 现在怎么办）、目录过期提示。
  - **错误归类（v1.1.6）**：正文不是市场约定的 JSON 时（反向代理 / 运营商劫持 / 登录页，
    常见于 HTTP 200 却返回 HTML），错误码取 `badResponse` 而**不是** `internal`——后者的三段文案
    是「宿主内部出错 / 看宿主日志」，与真实原因（被代理拦了）对不上，而 `err.badResponse.*`
    此前没有任何地方产生、成了死文案。4xx/5xx 仍按状态码归类。
  - **目录过期横幅的原因（v1.1.6）**：`catalog.error` 在 `/status` 里是**字符串错误码**、
    在 `/catalog` 里**不存在**，客户端两个形态都要认；认不出的码原样显示（`原因未知` 会让人
    没法判断是网络、限流还是源站挂了）。
  - **忙碌态按作业 key 归位（v1.1.6）**：每个写操作登记自己的 key（`install:<包名>` / `remove:` /
    `toggle:` / `refresh` / `self-update`），结束时**只清自己那把**。同一时刻同 key 的重复提交
    被直接吞掉（守卫读 ref 而非 state，否则同一批事件里连点两次会失效）。这样并发操作不会
    互相清空忙碌态（原先 `setJob(null)` 会让仍在进行的操作显示空闲 → 用户再点一次就是重复安装）。
  - 安装/卸载/开关：按钮进入进行中态（禁用 + 文案变化），完成后刷新列表并给出结果提示；失败显示 `error.message` 与 `hint`。
  - `pendingBuilds` 非空时展示「这个插件要执行构建脚本」确认条，用户确认后带 `approvedBuilds` 重新提交。
  - **重启询问弹窗（v1.2.0）**：任何写操作回来 `restart-required` / `requiresRestart:true` 时点亮重启横幅
    （原有行为），并**主动弹一次**询问窗「立即重启 / 稍后重启」——用户不必自己去横幅找那颗按钮。
    - 语义：**「稍后重启」不是「取消安装」**，改动已经装好，绝不回滚；横幅继续留在页面上等用户随时点。
      `Esc` 与点遮罩都等同「稍后重启」。默认焦点落在「稍后重启」（重启会截断流式回复，破坏性动作不做默认项）。
    - **批量只问一次**：`noteRestartFrom(payload, { label, defer, marketVersion })` 的 `defer:true`
      只记账不弹窗，由一键更新的收尾统一 `maybeAskRestart()`。没有这条，「一键更新（N）」会弹 N 次。
    - **只对「没问过的名字」弹**（`askedRestartRef`）：选过「稍后重启」的包不再重复打扰，
      但后来又装了别的东西时会再问一次。
    - 重启失败（助手没起来）必须**关掉弹窗**，否则它会永远停在「正在重启」而重启根本没发生。
    - 结构：弹窗渲染成 `.dshpm-root` 的**兄弟节点**（`React.Fragment` 包一层），带
      `role="dialog"` + `aria-modal="true"`；`prefers-reduced-motion` 规则必须**单独**列出
      `.dshpm-modalLayer`（它不在 `.dshpm-root` 内，靠 `.dshpm-root *` 覆盖不到）。
    - e2e 断言一律用 `elementFromPoint` 做**真实命中测试**：JS `.click()` 会绕过命中测试，
      覆盖层把按钮盖住也照样「成功」，那种断言等于没测。
- 文案 zh/en 双语，跟随宿主语言，不写死中文。
- 颜色一律用 CSS 变量并带兜底，例如 `var(--dsw-alias-label-primary, #1a1a1a)`；可用 token：`--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1`、`--dsw-alias-bg-layer-2`、`--dsw-alias-bg-overlay`、`--dsw-alias-border-l1`、`--dsw-alias-border-l2`、`--dsw-alias-brand-primary`、`--dsw-alias-label-primary`、`--dsw-alias-label-secondary`、`--dsw-alias-state-error-primary`、`--dsw-alias-state-success-primary`、`--dsw-alias-state-warn-primary`、`--dsw-alias-state-idle-primary`、`--dsw-specific-sidebar-fill`。
- 请求封装：`fetch(url, {signal})`；组件卸载/离开面板时 abort；所有响应按 §1 解析，`ok !== true` 时抛带 `code/message/hint` 的错误对象。
- 动效（v1.1.0）：全部由 CSS 驱动，三条不可违反的约束——① 基础样式里不写 `opacity: 0`（动效被关掉时元素必须直接可见）；② 只动 `transform`/`opacity`/`max-height`，不动宽高与位置；③ 升入类动画一律 `animation-fill-mode: backwards`（用 `forwards`/`both` 会把 `transform` 钉在末帧，卡片 hover 抬升与按钮按下缩放会全部失效）。
  `@media (prefers-reduced-motion: reduce)` 下关掉 `.dshpm-root` 内所有动画与过渡，内容按最终位置完全可见。
  错峰入场用内联 `animationDelay`（卡片 22ms×序号、列表行 26ms×序号，序号封顶 12）。
- **面板根的布局约定（v1.1.3）**：`.dshpm-root` 是「定高 + 可滚动」的 flex 列，所以**直接子项一律 `flex: 0 0 auto`**。
  依据是 CSS 的自动最小尺寸规则：flex 项只要带**非 `visible` 的 `overflow`**（例如通知条为了底部倒计时线加的 `overflow: hidden`），它的自动最小尺寸就是 **0**，于是整段溢出量都压到它身上、把自己的文字裁掉——v1.1.3 修的正是这个（通知条自然高度 36px、实际只渲染 16px，提示只剩半行；最小复现与实测数据见 `verify/REPORT.md` §12.12）。
  约束：**溢出由容器自己滚动消化，任何区块都不靠收缩来适配**。

## 5. 验收断言（verifier 用）

1. 临时 profile 启动 `dsh web` 成功，日志无 FAILED fiber。
2. 首页 HTML 的 `window.__DSH_BOOT__` 里存在 `id === 'deepseek-harness-market'` 的 entry，URL 形如 `/plugins/??deepseek-harness-market/client.js&rev=…`。
3. 该 URL 返回 JS 且包含 `__ModuleLoader__.load` 与 `id:"deepseek-harness-market"`。
4. `GET /plugin-market/status`、`/catalog?query=dsh&pageSize=5`、`/installed` 返回 `ok:true`，字段齐全。
5. 写操作的来源判定（**必须在带 cookie 的已鉴权会话上测**，否则会先被宿主信任层以空 body 403 拦掉，测不到插件自己的守卫）：
   - **桌面壳形状**：带 cookie、无 `Origin`、无 `Sec-Fetch-Site` → `200`（这是修复后的关键回归项）；
   - 带 cookie + `Origin=https://evil.example` → `403` 且 body 是我们的 `cross-origin` JSON；
   - 带 cookie + `Sec-Fetch-Site: cross-site` → `403`；
   - 带 cookie + 同源 `Origin` → `200`；
   - `GET` 到 POST 路由 → `405` + `Allow`。
6. `POST /plugin-market/install` 用目录外 spec 返回 400 `not-in-catalog`。
7. 卸载自身返回 400 `not-allowed`。
8. 目录缓存：连续两次 `GET /catalog` 第二次 `fetchedAt` 不变；`POST /refresh` 后变化。
9. **自更新通道**（`verify/self-update.test.mjs`，写这条时 43 条、**现在是 50 条**离线 + `verify/self-update-live.ps1` 真实端到端）：
   - `GET /plugin-market/self-update` 返回 `ok:true`，`latest` 等于仓库最新标签，`current === latest` 时 `updateAvailable:false`；
   - **一个源半残不能拖垮整次检查**：标签列表只给到旧版本、那个旧标签的清单 404 时，必须改用下一个源并成功；
   - 三个源全不通时 `502 self-update-unavailable` 且 `diagnostic` 列出三条失败原因；
   - **本机版本不可解析（如 `1.1.5-rc.1`）⇒ `self-update-unavailable`，不是「已是最新」**；`isNewer` 对不可比较的版本返回 `null`；
   - **源报了一个更高版本却拿不到它的清单 ⇒ 不得用更旧的候选盖成「已是最新」**（v1.1.6）；
   - 校验不过（sha256 / 长度 / 产物自证）时 `apply` **不调用** `pluginManager.installBundle`；
   - `index.json` 里写非 `releases/*.tgz` 的地址时拒绝且不下载；
   - **标签地址 404 时改用 main 分支的同一路径**；但拿到字节后哈希不符是硬失败，不换来源重试；
   - 端到端（`verify/self-update-live.ps1`）：临时把当前版本降到低于最新标签 → 真的下载 → 校验 →
     `pnpm add` 装进 scratch profile（依赖变为 `file:` 指向下载物）→ 结束时按字节还原本地 `package.json`。
10. **同一路径的 GET 与 POST 必须只有一个路由登记项**：路由表以 path 为键，登记两次会互相覆盖，`GET /self-update` 会变成 405。改这里要重跑 §5 第 9 条的 GET 断言。
11. **真实浏览器渲染**（`verify/ui-check.ps1` → `verify/market-ui.e2e.mjs`，90 条）：侧边栏入口可点开面板；头部只剩「刷新目录」一个按钮；页签栏是 `发现 / 已安装 / 可更新`，有 2 个可更新插件时页签角标显示 `2`；切到「可更新」页能看到两条记录，页头右侧**首屏就是「一键更新（2）」**与「插件市场更新」（带 `data-state`；启动时的自动检查没更新时停在 `checking`→`idle`，**首次进入必须是「插件市场更新」而不是「再次检查」**——用户报过的 bug，手动点过之后才到 `ready`）且**两颗都带 `--primary`**、页脚没有独立按钮（`drawerFoot` 为 0）、**有更新时不再存在多余的「检查更新」按钮**（用户第四轮：`["检查更新","插件市场更新"]` 是错的，应为 `["一键更新（2）","插件市场更新"]`）；每行仍有自己的「更新到 x.y.z」；点批量按钮时第一条返回 `restart-required`（**必须计为成功**并显示「重启 DSH 后生效」）、第二条由 CDP 注入 `EPERM` diagnostic 失败——汇总回执必须写「成功 1、失败 1」，失败行必须显示「文件被 DSH 占用」的专用短句，且批量进行中（按钮 `aria-busy`）页面里 `.dshpm-progress` 必须为 0（顶部黑条已删）；restart-required 之后必须出现「重启 DSH」横幅按钮（`.dshpm-restartBtn`：空闲态、可点、tooltip 写明流式截断；**e2e 绝不点击它**——会真的退出验收宿主，真实生命周期由第 14 条覆盖）；卡片/列表行的 `animation-name` 含 `dshpm-rise` 且 `animation-fill-mode` 是 `backwards`；切到 `prefers-reduced-motion: reduce` 后 `animation-name` 变 `none` 而列表行仍然可见（行数不变）；发现页搜索框**聚焦并输入关键字**后必须只有一颗清除键（`.dshpm-search` 内 `button` 精确 1——Chromium 对 `input[type=search]` 在这个状态下会自己再画一颗原生 ✕、按 `accent-color` 上色，靠 `.dshpm-input::-webkit-search-cancel-button` 的 `appearance:none` + `display:none` 关掉；e2e 在**生效的样式表里挑出我们这条**规则（宿主自己的 `._3Y3Nma_search` 同名规则不算数）、截图 `market-search-clear.png`，并断言点它会把输入框与按钮一起复位。原生 ✕ 只在聚焦时才画，失焦的截图验不出问题，所以截图前重新聚焦并打出 `activeElement`）；**三个页签页面共用一套布局**（v1.1.6，用户报「高度不对齐」）：三个 `.dshpm-tab` 按钮等高、页签由注册表生成并带 `data-tab`（顺序 `discover/installed/updates`）、每页 `.dshpm-page` 的「页签底边 → 页面顶边」节距都是 12px、**三个页面的第一行内容顶边完全一致**（容差 1px）、内容不足一屏时已安装与可更新两页等高，截图 `market-tab-alignment.png`。注意页面入场动画（`dshpm-rise` 自 `translateY(7px)` 起）与页签底线 0.26s 过渡会污染几何测量，断言前必须等动画落位）。
12. **文案与动效不变量**（`verify/client-copy.test.mjs`）：zh/en 键集完全一致；代码里用到的每个 `t("字面量键")` 都在两种语言里存在；没有僵尸文案键；被引用的 `@keyframes` 都有定义；没有任何升入动画用 `forwards`/`both`；顶部黑条进度条（`.dshpm-progress`）不存在；更新失败的 `EPERM`/拒绝访问必须被 `fileLockedDetail` 识别并切到 `err.file-locked.*`（三处接入：错误气泡、可更新行内、已安装行错误）；回执文案保持精简形态（`已刷新 {count} 个插件` 等）；「检查更新」合并状态机存在（`checkPhase`/`onCheckUpdates`/页脚 `drawerFoot` 已删、插件市场更新按钮同为 primary），
且**有更新时必须直接给「一键更新（N）」**（`var canUpdateAll = bundles.length > 0;`——不许再有
`checked && bundles.length > 0` 这个「先点一次检查」的前置条件；v1.2.0 用户第四轮改正）；`restart-required` 带 `applied: true` 且行内/批量按 `applied` 计成功（`已是最新` 与裸 `一键更新` 两个键已删除）；搜索框只有一颗清除键（样式表必须带 `.dshpm-input::-webkit-search-cancel-button` 的 `-webkit-appearance:none` + `display:none`，输入框保持 `type: "search"` 不靠改类型去重，我们那颗按 `props.queryInput` 条件渲染并接 `onQueryClear`）。
13. **安装 spec 钉版本**（`verify/install-spec.test.mjs`）：`pinnedNpmSpec` 在装之前被调用、只认「spec === 目录里的裸 npm 名 + 版本像 semver」、钉出 `name@version`；行为上，`POST /install {name}` 与 `{spec:裸名}` 都让假 `installBundle` 收到 `dsh-context@0.63.0`，GitHub 条目的 spec 保持 URL 原样。
14. **重启助手**（`verify/restart-helper.test.mjs`，离线、不碰真实 DSH）：启动规格必须 `detached` + `windowsHide` + `ELECTRON_RUN_AS_NODE=1`，helper 脚本缺失或参数不合法在 spawn 之前就拒绝；幂等（第二次请求回 `already` 且不再 spawn）；真助手两向——父 pid 已死则拉起且拉起前 env 里 `ELECTRON_RUN_AS_NODE` 已删（子进程必须 `detached` 才能在创建者退出后活着，Windows 实测），父 pid 活着则等满期限放弃、绝不拉起。客户端接线在第 12 条里盯：`POST /restart` 被真的调用、`restart-failed` 进错误码表、各写操作点亮横幅、探活「先见过死」才 `location.reload()`、60s 超时如实提示。
15. **目录身份层与内容校验**（`verify/catalog-identity.test.mjs`，写这条时 36 条、**现在是 38 条**，v1.1.6 新增）：
    `repoTail` 取 `/<owner>/<repo>/…` 的**前两段**（不是 URL 最后一段——monorepo 子目录地址会
    退化成 `dsh` 这类通用词；真实 4412 条逐条一致）；
    目录里不存在的 `@scope/<name>` **不得**命中同名的另一个包（这条会装错包），
    而 `@owner/<name>` 在 owner 对得上时**必须**命中（1431 条「从 git 安装」的现实形态）；
    同一仓库的多个子插件（`name` 含 `#`）要全部认回，不同 owner 争用裸仓库名时判歧义不匹配；
    npm 名精确匹配、仓库名兜底、大小写不敏感都要**照常命中**（修复不能误伤）；
    `validateCatalogPayload` 拒绝「`count>0` 而 `plugins` 为空」与条数相差过大的截断数据，
    同时放行真实快照与手工小目录；
    搜 `github` 不再命中 4412/4412，而粘贴**完整仓库地址**仍要搜到（url 只对地址形状的词生效）、
    多词是「与」、`jose` 能搜到 `José`；四种排序对正序/倒序输入结果一致且不改动入参数组；
    `paginate` 超出末页收敛到末页。
    真实快照（`_ref/data/plugins.json`）存在时额外跑规模复核；不存在也能单独通过。
16. **host 契约回归**（`verify/host-contract.test.mjs`，写这条时 27 条、**现在是 38 条**——v1.1.6 新增 18 条 +
    v1.1.7 新增 9 条，之后各轮陆续加到 38）：
    `sendError` 必须把
    `overrides.diagnostic` 写进响应体（无则不凭空造字段）；`sendChangeResult` 的 `ok` 用**真调
    handler 读响应体**的方式验六种 `application`/`error` 组合（`failed` ⇒ `false`；
    **`cancelled` 恒为 `true`**，否则客户端抛错、文案不可达）；`findCatalogItem` 同样**真调**——
    身份层（`id`/`npm`/`url`）命中即确定，显示名层唯一才确定、**重名报歧义且不返回任何条目**
    （真实 195 个重名，`dsh-memory` 对应 10 条 5 个不同 spec）；`restart` 的 `process.exit`
    安排**先于** `sendJson`（源码顺序）；`restart.js` 的 `child.on('error')` 先于 `pid<=0` 的
    提早返回、且该路径不置 `requested`；宿主的 `MANAGEMENT_MESSAGE/HINT` 是 `Map`（原型键不能
    穿过去）；`/catalog` 带 `error` 字段、`page` 带 `requestedPage`；`/self-update` 仍是单条
    `['GET','POST']` 登记。
    **v1.1.7 新增第 9 组（装后激活校验，8+1 条）**：真调 `verifyActivation` 验
    `live`（含版本一致）/ `restart`（不许因为条目在列表里就报 `live`）/ 版本不一致时
    `versionMatches:false` / `inert` / `broken` / `disabled` / `unknown`（含三种 `reasons` 与
    「无基线但列表里有它 ⇒ 仍报 live 且带 `no-baseline`」这条）；`failed`/`cancelled`/`overridden`/
    `pendingBuilds` 非空时返回 `null`；`activation` 真进入 `sendChangeResult` 的响应体、
    不传时字段不出现；外加一条源码形状断言确认 `install` 路由真的做了前后快照。
    这 8 处语义**逐个做过变异测试**（把每处语义破坏一次，对应断言必须失败）：8/8 全被抓到。
    **v1.2.0 加到 9 条**：新增「同一个候选名重复出现不算歧义」——按**真实调用点的候选形状**
    （`['dsh-kaomoji', 'dsh-kaomoji', 'TianJie52009/dsh-kaomoji', 'dsh-kaomoji', 'dsh-kaomoji']`，
    模拟 npm / name / requestedSpec / requestedName 撞在一起）断言必须拿回 `live` 而不是 `unknown`，
    并带反向断言（两个不同名字各自命中一个 bundle ⇒ 仍须 `ambiguous-bundle`）。
    这一条此前测不出来，是因为既有 7 条相关断言**全都只传单个候选名**、从不传重复项；
    该断言做了双向变异测试（改回不去重 / 只留第一个候选），2/2 全捕获。
17. **目录搜索记忆化回归**（`verify/catalog-search-cache.test.mjs`，写这条时 11 条、**现在是 15 条**，v1.2.0 新增）：
    搜索加了两处**跨请求复用**的缓存，而缓存是「写错了也照样能跑」的东西——结果依旧正确、
    测试依旧全绿，只在特定条件下静静给错答案，所以这一套是专门钉它的：
    ① `foldText` 按**字符串内容**记忆化 → `José`↔`jose` 必须仍双向命中、查询侧也要折叠
    （`JOSÉ` 与 `josé` 同结果）、同查询重复执行结果稳定；
    ② `buildMatchIndex` 按**数组身份**记忆化 → **换了目录数组就必须换索引**（先让旧数组
    进缓存，再拿新数组 join，新数组里没有的包**不得**被标成已安装；旧数组仍要答对自己），
    `joinInstalled` 与 `joinBundles` 共用索引交替调用不得互相污染，`null`/空数组不炸；
    ③ 真实快照（4412 条）上复核：记忆化前后同一批查询逐条一致、搜 `github` 仍不返回全量、
    `@owner/name` 别名仍认回 ≥400/500 条（索引没被缓存改成另一种语义）。
    **变异测试 4/4 全捕获**：索引换数组时不重建 / 索引改用数组长度当键 / `foldText` 改用
    字符串长度当键 / 查询侧不再归一化；变异后按字节还原。
    另记一条教训：第一版变异「删掉整个索引快速路径」**没有被捕获**——那是把缓存去掉、
    每次都重建，语义仍正确、只是变慢；**「变异没被捕获」未必是断言弱，可能是变异本身不构成错误**。
    本条另含 v1.2.0 独立审计发现的三处修复的回归：**`nameKeys` 必须用 `normalizedKey` 当键**
    （原本用原始 repo 名、而查表会小写化：真实目录 88 个含大写仓库名里 0 个命中自己、
    5 个标到另一个 owner 的同名小写仓库——`DSH-model-router` → `superboy911/dsh-model-router`；
    修复后 0→82 命中自己，剩余 6 条经查为「同名 npm 包优先」与「不同 owner 真撞车判歧义」，
    都是设计而非缺陷）；**大写仓库名要能被全小写探针命中**；**并发 `ensure()` 只归一化一次**
    （8 个等待者必须共用同一个 `plugins` 数组，否则按数组身份的索引缓存全失效）。
18. **`ok` 推导规则的一致性**（`verify/self-update.test.mjs`，写这条时 45 条、**现在是 50 条**，v1.2.0 新增 3 条）：
    `application:'failed'` ⇒ `ok:false`（**即使宿主没带 `error`**），
    `application:'cancelled'` ⇒ `ok:true`（用户自己取消的，客户端要靠 `application` 渲染
    「已取消」；`ok:false` 会让 `requestJSON` 直接抛错，那条文案永远不可达），
    带 `error` 而没给 `application` ⇒ 回落 `failed` 且 `ok:false`。
    这三条规则在 `self-update.js`、`sendChangeResult`、`/toggle` 三处必须**完全一致**——
    审计发现前两处漂移会让**一次失败的自更新 HTTP 200 + 绿色「更新成功」**。
    **更正（4e1e873 修完后回写，替换本条原先的「故意保留、未修」）**：客户端
    `applySelfUpdate()` 原先确实在 `.then()` 里**无条件** `markSelfDone()` + 绿色
    `notice.selfUpdated`（只看 HTTP `ok`，不读 `application`），但**现在它先读
    `application`**：`failed` → `phase:'error'` + 错误回执、不 `markSelfDone()`；
    `cancelled` → 「已取消」；`ok` 规则本身也已在 `self-update.js` 与 `sendChangeResult`
    对齐（`pendingBuilds` 非空 ⇒ `ok:true`，空结果不算 `applied`）。回归：
    `verify/truth-report.test.mjs`（行为断言）+ `verify/self-update.test.mjs` 的 ok 推导三条。
    仍**不为自更新单列激活校验与批准入口**，理由只是**不可达**：市场包
    `dependencies`/`optionalDependencies` 皆空、无 `postinstall`/`prepare`，
    `installBundle(<本地 tgz>)` 不会产生 `pendingBuilds`——不是「改了会假绿灯」。
19. **错误归类行为回归**（`verify/error-classify.test.mjs` 18 条，v1.2.0 新增）：
    **不是源码形状断言**——把真 bundle 里的 `fileLockedDetail` / `supplyChainDetail` /
    `registryUnreachableDetail` / `shortFailureText` 抠出来**在同一作用域求值**（后两者内部调用前两者，
    分开求值会得到未定义），再喂**从用户真实 pnpm 日志逐字抄下来的原文**。钉的是三类原因不许互相抢，
    优先级固定为 **供应链策略 > 文件占用 > 网络**：
    ⓪ **被 pnpm 供应链策略拦下**（`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` /
    `failed supply-chain polic` / `minimumReleaseAge cutoff`）命中 `err.supply-chain.*`，
    且**优先于网络判定**——这类失败的日志里必然带着 pnpm 放弃下载留下的 `UND_ERR_DESTROYED`
    与镜像 URL，网络正则会**误命中**，判成「连不上源」会让用户去配镜像而真正原因在发布冷静期上。
    文案必须**显式排除网络方向**（zh 的 next 里不许出现 `.npmrc`/`registry=`），并把
    「同一个包只能写一条规则」这个坑写进去；
    ① **连不上 npm 源**（`ECONNRESET` / `ETIMEDOUT` / `ENOTFOUND` / `EAI_AGAIN` / `ECONNREFUSED` /
    `UND_ERR` / `socket hang up` / `Request took Nms` / `ERR_PNPM_FETCH*` / `ERR_PNPM_META_FETCH*`）
    命中并把错误气泡切到 `err.registry-unreachable.*`（下一步给「在 profile 目录建 `.npmrc` 写
    `registry=https://registry.npmmirror.com`」）、行内短句说「配镜像后重试」、详情行露出诊断原文；
    ② **文件被占用**（`EPERM` / `EACCES` / `EBUSY` / 拒绝访问）命中 `err.file-locked.*`，且**优先于**
    网络判定（诊断里可能混着 registry 字样）；
    ③ **不许误伤**：版本不兼容、包名不存在、中文「网络」二字、以及**只提到 `registry.npmjs.org`
    字样本身**都**不得**命中——所以匹配集里刻意没有裸词 `network`/`registry`，否则等于换一种撒谎。
    **变异测试 6/6 全捕获**（删签名 / 放裸词进匹配集 / 去掉占用优先闸门 / errorCopy 不切文案 /
    行内不报镜像 / 详情行不露诊断），变异后按字节还原。
    一条教训：**「变异没被捕获」先怀疑测试，而不是急着加断言**——第一版「行内短句不报镜像」
    没被捕获，查下来是我根本没测 `shortFailureText`，补上行为断言后才 6/6。
    另一条（v1.2.0 末轮）：加 `supplyChainDetail` 时套用同一套抠函数写法，**忘了把它加进
    求值 bundle**，门禁立刻报 16/18 失败、错误信息全是 `supplyChainDetail is not defined`
    ——这类「测试替身没跟上被测代码」的失误必须靠门禁兜住，不能靠记性。
19b. **`errorCopy` 与开关回执的行为回归**（`verify/client-errorcopy.test.mjs`，写这条时 22 条、**现在是 31 条**，v1.2.0 新增）：
    `error-classify` 只调三个 detail 函数 + 正则断言 `message:` 那一行，**从不执行 `errorCopy`**
    ——而 `errorCopy` 才是真正决定用户看到哪段文案的函数，它把「选中哪个 prefix」和「兜底是否覆盖
    why」这两件事组合起来。第二轮审计正是钻了这个空子：命中 registry-unreachable 之后 why 被宿主
    通用句覆盖，把 `76110d9` 那次修复整个抵消。（**测试了零件 ≠ 测试了装配。**）
    做法同样是抠真函数同作用域求值（`t` 桩返回 key 本身，选中哪个前缀直接体现在结果里）。
    v1.2.0 末轮补 8 条，其中 2 条来自**本次用户报的真实故障**：
    ① 用从 `operation-CQMIcN/pnpm.log` 逐字抄下的原文喂 `errorCopy`，必须得到
    `err.supply-chain.*`（修复前实测是 `err.registry-unreachable.*` + `next=配镜像`）；
    ② 补一条**直接调用** `registryUnreachableDetail` 的断言——它原本是 M2 变异测试里
    **唯一没被捕获**的那条（两条调用路径都先判了供应链，所以那段自让开代码当时不承重）。
    保留它是因为将来任何新调用点都可能直接用；补上断言让这份意图变成可验证的。
20. **构建脚本待批准的批准路径**（`verify/build-approval.test.mjs` 9 条，v1.2.0 新增）：
    这条契约此前**只写在宿主那一侧**、插件这边漏了，漏的后果是**批准入口完全不可达**。
    宿主把「pnpm 因未批准的构建脚本非零退出」折成
    `ChangeResult = { application:'failed', error, pendingBuilds:['<pkg>'] }`——语义是
    **「没装成，但只差用户批准一下」**，而**不是**失败到底（宿主另有 `readPendingBuilds` /
    `approveBuilds` 专门支持这条路径）。因此：
    ① `pendingBuilds` 非空 ⇒ **`ok` 必须为 `true`**。回 `ok:false` 会让客户端
    `requestJSON` 在 `ok!==true` 时直接抛错，客户端「读 `payload.pendingBuilds` 弹批准框」
    就成了**永远不可达的死代码**，用户只看到一条普通错误、没有任何批准入口（真实表现：
    「装了永远装不上」）；
    ② `pendingBuilds` 只透传**字符串**（脏数据不进 UI）；
    ③ 真正的失败（无 `pendingBuilds`）仍 `ok:false`，`cancelled` 的放行语义不变
    ——修这条不许把其他失败一起放行。
    该套件把真 `sendChangeResult` 抠出来**真调并读它发出的响应体**（源码形状断言测不出
    `ok` 的推导行为）。真实浏览器 e2e 的 [10] 段另有一层：断言批准确认条出现过、
    点了名要跑的包、有「允许并安装」按钮、toast 指路。
    **变异测试 4/4 全捕获**（回到旧规则 / 无条件放行 / 不透传 / 不过滤），变异后按字节还原。
21. **「不说谎」两条路径的行为回归**（`verify/truth-report.test.mjs` 7 条，v1.2.0 新增）：
    NEW-1 = 批准死路（`pendingBuilds` ⇒ `ok:true`，见第 20 条）；NEW-2 = **自更新假绿灯**——
    直接调 `apply()` 喂 `{ application:'failed' }`（宿主的 `error` 是可选字段，可以为空），
    断言 `ok:false` 且 `/self-update` 这条出口把它报成 502，**HTTP 200 + 绿色「更新成功」
    必须不可复现**。它与 `client-errorcopy` 的 `application` 分支断言一起构成两侧证据：
    宿主不许把失败说成成功，客户端拿到 `failed` 也不许 `markSelfDone()`。
22. **桌面版一键重启的拒绝路径**（`verify/restart-unsupported.test.mjs` 8 条，v1.2.0 新增）：
    ① `errorCopy` 收到真实 409 载荷 `{code:'restart-unsupported', …}` 时 title/why/next 走
    `err.restart-unsupported.*`；**反向对照**：未知码仍把宿主原话塞进 `why`（兜底不许砍）；
    ② `startRestart()` 的失败分支必须回到 `phase:'failed'`（可重试）并关掉询问窗、
    `beginRestartProbe()` 不得被触发（没真重启就不许探活）；
    ③ **已知码的 `why` 不被宿主原话覆盖**，且对 `install-failed` 同样成立（泛化，
    不是只修 `restart-unsupported` 一处）。
23. **发布工作流的反向断言**（`verify/release-workflow.test.mjs` 14 条，v1.2.0 后期新增）：
    钉住「npm 发布只能由 `publish-npm.yml` 亲自执行」——npm 的 Trusted Publisher 按
    `job_workflow_ref` 里的**文件名**匹配，而实测 `workflow_call` 下该字段指向**被调用**的文件
    （真因与 CI 证据见 [RELEASING §4.2.1](RELEASING.md)）。其中一条是**反向**的：
    `pack-release.yml` 里**不得出现 `npm stage publish`**（自己写一遍步骤正是复发两次的写法）。
    另有：幂等闸门锚定到具体 step、被调用方与调用方**双侧** `id-token: write`、
    `npm@latest` 与 `registry-url` 两个历史坑不得回潮、临时 OIDC 探针不得残留。
    套件本身做过**变异测试 7/7 CAUGHT**（含「把发布命令写回 pack-release.yml」）。


### 补充：入口偏好与诊断导出（v1.5.x 借鉴整改）

- `GET /plugin-market/market-prefs` / `POST /plugin-market/market-prefs`：读写市场入口偏好（持久化于 `<profileDir>/market-prefs.json`）。字段：`pluginsTab`（默认 `true`，官方插件页标签）、`sidebarEntry`（默认 `false`，独立侧栏入口）、`channel`（可选，`stable`/`beta`/`dev`；不填时不写入存储，自更新按已装版本类型推导）。写操作需同源 POST。当 `pluginsTab` 与 `sidebarEntry` 同时为 `false` 时返回 `400`（`last-door-closed`），「最后一扇门」不能关。
- `GET /plugin-market/install-jobs/diagnostics?id=<jobId>`：导出已脱敏的诊断文本（用户目录替换为 `~`、URL 凭据与 token 前缀打码、控制字符剥离），供客户端「复制诊断」按钮使用。
- `GET /status` 响应新增 `marketPrefs` 字段；`/installed` 的 `bundles[]` 新增 `manifestWarnings`（宿主共享依赖放入 `dependencies` 的静态体检提示）；`activation` 新增 `versionIssue`（`downgrade` / `mirror-lag` / `newer-than-expected`）用于区分降级与镜像延迟/观察期差异。
