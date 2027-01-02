<h1 align="center">deepseek-harness-market</h1>

<p align="center"><a href="https://github.com/Winnie-0721/dsh-plugin-market/blob/main/plugin-market/README.md">English</a> · <strong>简体中文</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/deepseek-harness-market"><img alt="npm version" src="https://img.shields.io/npm/v/deepseek-harness-market?label=npm" /></a>
  <a href="https://www.npmjs.com/package/deepseek-harness-market"><img alt="npm downloads" src="https://img.shields.io/npm/dt/deepseek-harness-market?label=downloads%20total" /></a>
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/releases/latest"><img alt="GitHub release" src="https://img.shields.io/github/v/release/Winnie-0721/dsh-plugin-market" /></a>
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/Winnie-0721/dsh-plugin-market" /></a>
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/blob/main/LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg" /></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img alt="DeepSeek Harness 0.4.x" src="https://img.shields.io/badge/DeepSeek%20Harness-0.4.x-blue" /></a>
</p>

<p align="center"><strong>装进 DeepSeek Harness 里的插件市场。</strong></p>
<p align="center">在 DSH 的「插件市场」中查找插件、核对来源、安装和更新。在「插件 → 我的」里管理已安装插件。</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Winnie-0721/dsh-plugin-market/main/docs/assets/market-discover.png" alt="插件市场：官方插件页内的发现与可更新两个标签，支持搜索与分类" width="880" />
</p>

<p align="center">
  <a href="#快速开始"><strong>安装</strong></a> ·
  <a href="#界面速览">界面速览</a> ·
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md">设计文档</a> ·
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md">接口契约</a> ·
  <a href="https://github.com/Winnie-0721/dsh-plugin-market/releases/latest">Release</a>
</p>

## 为什么做它

- **发现**支持搜索插件名、包名、作者或描述。可按分类、安装来源（npm / Git / tarball）筛选，搜索默认按相关性排序；重复目录 ID 会明确标记并禁止安装。卡片展示来源、作者声明的 DSH 兼容范围与「详情」入口。
- **插件详情**列出介绍、作者、版本、更新日志或发布页、安装来源和扫描结果。先核对这些信息，再点「安装」并确认目标。缺少兼容范围时会提示待确认。
- **可更新**显示当前版本、目标版本和更新原因。可逐条、勾选或全部更新，也可暂缓某个版本。完成后在本次更新结果里核对已安装版本，留意待重启或回装提示。
- **管理工具**位于市场右上角，提供只读体检、清单导出和导入比对。
- **插件 → 我的**由 DSH 管理启用、停用、配置和卸载。

- **目录大，读得快。** 社区精选目录 [awesome-dsh-plugin](https://awesome-dsh-plugin.com/plugins.json) 18000+ 条（每日更新）；按**分片清单优先、npm 镜像兜底、官方单体 URL 最后**的顺序读取，分片按 sha256 增量复用、支持 ETag 条件请求与缓存到期后台刷新（SWR），抓取、缓存、重试、降级全在宿主进程，浏览器只读自家接口。
- **更新结果可核对。** 批量更新按顺序执行。需要重启的更新会单独提示，回装旧版计为失败，取消、跳过和待核实的操作分别统计。目录不可用或版本未知时会说明检查范围。
- **市场会更新自己（走 npm 轨道）。** 启动按 **npm 公开 registry 版本**自检（GitHub Release 先于 npm 暂存批准出现时不亮假「更新」按钮），走宿主官方 `updateBundle` 更新（npm SRI 与 lockfile 保证完整性，失败回装旧版，需要构建脚本批准时弹确认条），四态齐全；`requiresRestart` 按宿主结果返回，装完**不假装已生效**。
- **「要重启」这件事如实说，而且刷新页面丢不掉。** 需要重启宿主的改动，面板不会悄悄变绿；记账在**宿主半**（`/status.pendingRestart`）而不是页面内存里，所以刷新只丢界面、丢不掉事实。`dsh web` / CLI 下还给一键**「重启 DSH」**（detached 等待、死透再拉起，探活先见过宿主死过一次才自动刷新页面）。**桌面端故意没有这颗按钮**——三条各自独立的理由（壳的 IPC 白名单里没有「请壳重启自己」这种消息、宿主一退出壳就当致命故障、那个「启动失败」框里有一颗「停用所有第三方插件」）写在 [API-CONTRACT §2.6](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md)，桌面端改说「关掉窗口再打开」；见 [ROADMAP 第 6 条](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/ROADMAP.md)。
- **边界收得紧。** 只装目录内插件、只走宿主 `pluginManager`、写操作只收同源 POST（64 KiB）、目录包 `dist.integrity` 必校验、市场拒绝卸载自己。
- **像宿主的一部分。** 颜色只用宿主 `--dsw-*` 主题 token 并带兜底值，文案 zh / en 跟随宿主语言；深色 / 浅色、窄屏、`prefers-reduced-motion` 都如实处理（e2e 逐条盯着）。

## 界面速览

**主入口默认在官方「插件」页顶部的「插件市场」标签（`plugins.tab`，紧邻「我的」）；侧边栏独立行是可选开关（默认关）：**

<p align="center">
  <img src="https://raw.githubusercontent.com/Winnie-0721/dsh-plugin-market/main/docs/assets/market-entry-sidebar.png" alt="侧边栏面板列表中的插件市场入口，带更新角标" width="480" />
</p>

**可更新页支持逐条更新和一键更新。下图使用两条测试数据。**

<p align="center">
  <img src="https://raw.githubusercontent.com/Winnie-0721/dsh-plugin-market/main/docs/assets/market-updates.png" alt="可更新页的一键更新与逐条更新按钮" width="880" />
</p>

## 快速开始

```sh
dsh plugin --profile web add deepseek-harness-market
```

1. 装完重启一次 `dsh web`（或让桌面端重新组合），刷新页面——打开官方**「插件」**面板，点顶部的**「插件市场」**标签即可进入（或在右上角「添加插件」下拉菜单点「浏览插件市场」）。习惯独立侧边栏入口的话，可在市场详情页的设置卡里打开「显示独立侧边栏入口」（至少保留一个入口）。
2. 在**发现**中搜索或按分类、来源筛选。打开**详情**，核对安装来源、版本和风险提示，再点击「安装」并确认。
3. 查看安装回执和详情页核对安装结果。进入**可更新**检查新版本，勾选要更新的插件，确认后核对结果。需要启用、停用、配置或卸载时，前往 DSH 的「插件 → 我的」。
4. Windows 一键安装（含 profile 备份与回滚）：

   ```powershell
   pwsh -File scripts\install-into-profile.ps1 -Profile desktop
   ```

5. 也可以直接装 [GitHub Release](https://github.com/Winnie-0721/dsh-plugin-market/releases/latest) 附件——每个 Release 页面都给一条可复制的命令。

### 修复旧版市场留下的 npm 安装来源

在仓库根目录运行 `node scripts/migrate-npm-sources.mjs "$HOME/.dsh/profiles/desktop"` 预览。核对列表后，在命令末尾添加 `--apply` 写入。若使用其他 profile，请替换目录。迁移期间避免同时安装或更新插件。

脚本只处理与已安装包名、版本和 pnpm 9.0 格式锁文件匹配的 `registry.npmjs.org` 压缩包地址。它会先备份两份清单到 profile 下的 `.plugin-manager/market-backup-*`，保留版本和完整性校验值。迁移后重新打开「可更新」检查。还原时退出 DSH，将同一备份中的两份文件一起放回原目录。

> 兼容 DSH **0.4.x**；npm 走暂存发布（需人工批准才公开），GitHub Release 可先于 npm 出现，版本规则与发布流程见 [docs/RELEASING.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/RELEASING.md)。
> 还没有 DSH？`npx @deepseek-ai/dsh web` 起一个本地实例。

**该不该重启、怎么重启**（面板上说的也是这一套，不糊弄）：

| 你在用什么 | 市场装上「宿主半」的改动之后 | 你该做什么 |
|---|---|---|
| `dsh web` / CLI | 面板亮出「待重启」横幅，横幅里有**「重启 DSH」**按钮 | 点它，或者自己重启命令 |
| **桌面端应用** | 同一条横幅，**但没有按钮** | **关掉窗口再重新打开** —— 刷新页面不会加载新的宿主代码 |

## 它怎么工作

一个 npm 包同时带两半，按官方插件规范装进宿主：

- **host 半（宿主进程）**：named-export `name` / `inject` / `apply` 并声明 `Config` schema（`allowRestart` 可选布尔、`installConcurrency` 1–4 默认 1，基于 `@deepseek-ai/schemastery`）的 Cordis function plugin；`ctx.webServer` 注册一条 prefix 路由，`ctx.on('plugin-manager/update-state')` 跟踪升级阶段，`ctx.get('pluginManager')` 桥接安装与更新能力。目录抓取、增量缓存与自更新检查都在这里——**浏览器不碰文件系统，也不直接请求第三方 registry**。
- **client 半（浏览器）**：`ui-market/lib/client.js` 单文件 bundle，经 `window.__ModuleLoader__.load({ id, factory, meta })` 注册；只依赖平台模块（`react`，以及可选的 `@deepseek-ai/dsh-client-ui-primitives`——拿不到时退回原生 `title`），样式通过 `meta.stylesheets` 交给宿主 renderer 托管。
- **席位与声明**：主入口注册官方 `plugins.tab`（`order: -1`），并在 `plugins.add.actions` 菜单与 `plugins.bundle.config` 配置卡注册对应项；可选的独立侧边栏（`sidebar.panellist`）与 `main` 面板由一个门控成对挂载（默认关，含「最后一扇门」保护），导航走 `ctx.layout.selectPanel`；`package.json` 声明 `dsh.bundle.patch`（bundle 补丁层）与 `dsh.client`（`platform: web` + `./client` 导出）。
- **接口是冻结的**：host ↔ client 的端点、响应与错误码以 [docs/API-CONTRACT.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md) 为准，改契约先改文档与回归测试；与官方规范的逐条对照见 [docs/PLUGIN-MARKET.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md)。

## 数据来源

| 顺序 | 来源 | 地址 | 本机实测 |
|---|---|---|---|
| 1 | **分片清单（首选）** | `awesome-dsh-plugin.com/catalog.json` + `shards/*.json`（每片 sha256） | 未变分片按哈希复用，只下载变化的分片 |
| 2 | **npm 镜像（兜底）** | `dsh-plugin-catalog` 包（npmmirror → npmjs） | **289 ms**（早期实测） |
| 3 | 官方单体 URL（最后兜底） | `awesome-dsh-plugin.com/plugins.json` | GitHub Pages 不可达时较慢（仅兜底） |

分片模式只下载并解析变化的分片；缓存超过 TTL 后请求立即拿到旧快照、后台异步刷新（SWR），`ETag` 条件请求在内容未变时直接返回 304。npm 镜像兜底仍然必要：DSH 只认 `HTTP(S)_PROXY` 环境变量、不读 Windows 系统代理。
默认地址可用 `DSHM_REGISTRY_URL` / `DSHM_NPM_MIRROR` 覆盖。

本仓库按官方插件规范**重新实现**，参考了 [dsh-market](https://github.com/dsh-market/dsh-market) 的目录来源与产品取舍，但不是它的拷贝：功能面收敛到「在侧边栏装 / 管插件」这一个闭环。

## 安全边界

- 只允许安装**目录内**的插件；目录条目带 `dist.integrity` 时必须校验通过才使用。
- 安装 / 卸载 / 启用 / 停用只走宿主 `pluginManager`——与 `dsh plugin add` 同一条路径、同一套构建脚本审批规则。
- 写操作只收**同源 POST**（64 KiB 上限），不接受跨源、不拿 GET 改状态。
- 市场**拒绝卸载自己**。
- 只读体检与清单比对只核对事实，绝不自动安装、修复或改配置；导入比对中的私有源、`file:`/`link:` 与本机路径均标为不可移植且不泄漏。
- 所有出前端的错误诊断与安装日志统一经 `lib/redact.js` 脱敏（用户目录替换为 `~`、URL 内嵌凭据/token 前缀打码、剥离控制字符、限长环形缓冲），并提供「复制诊断」按钮一键导出脱敏上下文。
- 自更新的版本源与安装源都是 npm 公开 registry（避免 GitHub Release 先建、npm 暂存未批的时间差）：走宿主官方 `updateBundle` 更新，完整性由 pnpm 的 npm SRI 与 lockfile 保证，失败由宿主回装旧版并如实标为「更新未生效」，见 [API-CONTRACT §2.9](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md)。

[设计与安全决定](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md) · [已知限制](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md#7-已知限制与后续工作) · [接口契约](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md)

## 开发与验收

```sh
# 真实浏览器 e2e：起 scratch 宿主 + headless Edge，驱动真引擎断言并落截图
pwsh -File verify\ui-check.ps1

# 发布门禁：node --check + verify/*.test.mjs 全跑（不改版本、不打包、不发布）
pwsh -File scripts\release.ps1 -LocalOnly

# 正式发版（本地只到这里）：门禁 → 递增 → 提交 → 打标签 → 推送
# 推上去的标签并列触发两个 GitHub Actions 工作流：
# pack-release.yml（门禁 → 打包 → GitHub Release）与 publish-npm.yml（npm stage publish，需人工 2FA 批准）
# 两者不通过 workflow_call 互相调用（真因见 docs/RELEASING.md §4.2.1）
pwsh -File scripts\release.ps1 -Bump patch
```

门禁**自动发现** `verify/*.test.mjs`（涵盖文案键、状态机、安装 spec、自更新通道、
来源判定、发布工作流回归……），逐套跑。其中
[`release-workflow.test.mjs`](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/verify/release-workflow.test.mjs) 有一条**反向断言**：
`pack-release.yml` 里不得出现 `npm stage publish`——把发布步骤再写一遍正是**吃过两次**的那个 bug
（[真因与 CI 实际证明了什么，RELEASING §4.2.1](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/RELEASING.md)）。
真实浏览器 e2e 不进门禁（要浏览器与 scratch 宿主），改客户端半或自更新通道后手动跑；
独立验收报告见 [verify/REPORT.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/verify/REPORT.md)。

## 仓库结构

| 路径 | 内容 |
|---|---|
| [plugin-market/](https://github.com/Winnie-0721/dsh-plugin-market/tree/main/plugin-market) | 插件包本体：host 半（`lib/index.js` / `catalog.js` / `catalog-npm.js` / `http.js` / `self-update.js` / `restart*.js`）+ web client 半（`ui-market/lib/client.js` 单文件 bundle）+ `cordis.patch.yml` |
| [.github/workflows/](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/.github/workflows/publish-npm.yml) | `pack-release.yml`（标签 → 门禁 → 打包 → 建 Release）与 `publish-npm.yml`（**唯一**的 npm 发布实现，标签并列触发、走暂存发布——不经 `workflow_call`） |
| [docs/API-CONTRACT.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md) | host ↔ client 的冻结接口契约（端点、响应约定、目录抓取策略） |
| [docs/PLUGIN-MARKET.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/PLUGIN-MARKET.md) | 设计与官方规范逐条对照、数据源决策、安全决定、限制、验收结论 |
| [docs/RELEASING.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/RELEASING.md) | 版本规则、发布链路、npm 发布三次翻车的真因、分发路径 |
| [docs/ROADMAP.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/ROADMAP.md) | 下一步做什么、不做什么，都带实测证据与代价 |
| [docs/TEAM-BRIEF.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/TEAM-BRIEF.md) | 实现期的环境事实与 API 签名（供协作 / 复现） |
| [scripts/](https://github.com/Winnie-0721/dsh-plugin-market/tree/main/scripts) | 安装 / 回滚与发布脚本 |
| [verify/](https://github.com/Winnie-0721/dsh-plugin-market/tree/main/verify) | 回归测试 + 真实浏览器 e2e + 独立验收报告 |

## 许可

MIT。目录数据与其来源仓库的许可归 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 所有；本仓库不包含第三方源码。
