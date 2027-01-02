# dsh-plugin-market v2.0.0 整版验收报告（开发期版本冻结，未发布）

> 日期：2027-01-02  ·  分支工作树：`E:\AI\DeepSeek Harness\Dsh\.agents\worktrees\dsh-a520622a-d326`
> 基线提交：`7135b7e9b97e8f948b95dc65365047a4e67150f3`（origin/main）
> 当前状态：七个功能任务全部开发完成并验证，版本严格冻结在 **1.5.0**（主包 / 内嵌 UI / 精确依赖均为 1.5.0），未 commit、未 push、未打 tag、未发布。

## 一、结论摘要

> 代码质量优化记录（用户要求「不损失功能的情况下剔除无用代码」后追加，版本仍冻结 1.5.0）：
> - 剔除未引用的函数/变量/导入：client.js 中死函数 openMarketPanel、useActivePanel、未用样式常量 boxCardStyle 等 4 个与 SELF_NAME、只写不读的 panelRetryUsed 与 riskyCount、installItem 中两分支完全相同的 _skipPreview 判断、updateAll 中挂在函数对象上的临时状态与永不可达的二次 runBatchUpdate 分支；index.js 中未使用的导入（catalogTargetOf、validateMarketPrefs、createRedactedRing）、未用变量 requestedKind、空转 map 回调、同值重赋 spec 分支，并简化 listVersions 探测缓存（只缓存成功的版本字符串，查不到不写缓存以便恢复后立即重试）与多余的 registryNewerAvailable / catalogListed 载荷；update-snooze.js 未用导出 snoozeRuleKey、install-jobs.js 未用常量 INSTALL_JOB_STATES、client-settings.js 未用 localeListeners、catalog-shard-fetch.js 未用 Buffer 导入、format1 转换脚本死选项与空分支；同时修复残缺注释与多余空行。
> - 保留所有被测试直接 import 的工具函数/常量（如 filterPlugins、paginate、repoTail、getSearchCacheDiagnostics、findCatalogItem）以及被测试源码形状断言钉住的调用结构，未通过删测试或放宽断言过关。
> - 复验结果：release.ps1 -LocalOnly 67/67、真实 Edge E2E 105/105、双 DSH 版本（0.4.1-alpha.1 / 0.4.0-rc.2）四阶段真实 tgz 冒烟全部通过；client.js 较清理前减少约 1.2 KB 原始代码，版本字段仍为 1.5.0 / 1.5.0 / 1.5.0。


> 补充修复（用户反馈「有 1 个插件暂时无法确认版本」后追加，仍保持 1.5.0）：定位到桌面 profile 中 `dsh-prime-memory@0.40.0` 未被社区目录收录，导致旧逻辑 `latest=null` 计入 `unknown=1`（而 npm 上 0.40.0 已是 `latest`）。已修复为目录未收录的 registry 包通过宿主 `listVersions`（缓存/并发 2/2.5s 超时取消）核实真实版本并点名剩余未知包；新增 `verify/update-unknown-version.test.mjs`。补充后复验：`release.ps1 -LocalOnly` **67/67**、真实 Edge E2E **105/105**，隔离真实宿主 + 真实目录快照下实测 `dsh-prime-memory` 返回 `latest="0.40.0", latestSource="registry"`、`catalog.unknown=0`。注意：你桌面 profile 当前通过 `link:E:/Code/dsh-plugin-market/plugin-market` 加载代码，如需立即生效需将改动同步到该目录并重启桌面 DSH（本 worktree 未改动主目录）。

- **离线门禁**：`pwsh -File scripts/release.ps1 -LocalOnly` 全绿，**66/66** 测试文件通过（含 7 个新增回归测试文件），版本算术/档位自检、来源判定矩阵、双 pack 内容检查全部通过。
- **双真实宿主冒烟**：`DSH 0.4.1-alpha.1` 与 `DSH 0.4.0-rc.2`（均 Node 24.22.3 + pnpm 12.14.0，独立临时 `DSH_HOME`）四阶段真实 tgz 冒烟全部通过（1.5.0 首启 → 隔离目录模拟升 1.5.1 → 关闭 UI 行重启 → 恢复 UI 行重启；每步校验组件激活、设置客户端模块加载、未认证请求返回 401）。
- **真实浏览器 E2E**：系统 Edge（headless）+ CDP，`verify/ui-check.ps1` **105/105 通过**（其中安装/更新的 `/install` 由 CDP 桩拦截，安装确认弹窗、未扫描风险呈现、多选/全选/暂缓/体检/导入比对均有真引擎断言；真实安装另由 `host-smoke` 与 TRUST/INDEX 真机脚本验证）。
- **1.5.0 → 候选 2.0.0 真实升级**：在隔离目录生成 2.0.0 候选（主包/UI/精确依赖同步 2.0.0，`versionCode=20000`），在双 DSH 版本上同时验证两条路径，均 **100% 通过**：
  - 路径 A：npm 正式发布的 `1.5.0`（尚无 `market-prefs`）→ 候选 `2.0.0`：升级后版本回读 2.0.0、内嵌 UI 加载、已装第三方插件 `dsh-plan-note@0.1.2` 保留；人为写入损坏的暂缓 JSON（`{broken`）与未知 schema（`schemaVersion:99`）摘要文件后重启，市场正常启动且安全退化为空列表。
  - 路径 B：基线 `main 7135b7e` 的 `1.5.0`（含入口偏好）→ 候选 `2.0.0`：设置 `pluginsTab:false, sidebarEntry:true` 后升级，重启后偏好原样保持。
- **未满足/待用户决策项**：见第五节（预构建 tarball 直接安装安全阻断、包体大小预算超出更严 10% 线、CI 远端运行因未授权 push 尚未在远端跑）。

## 二、七项任务验收矩阵

| 任务 | 状态 | 关键实现文件 | 验证证据（本机实测） |
| - | - | - | - |
| MARKET-GATE-01 | 完成 | `.github/workflows/ci.yml`、新增 `verify/ci-pnpm.test.mjs` | CI gate/host-smoke 固定 pnpm 12.14.0 + Node 24.22.3 并打印版本；`release.ps1 -LocalOnly` 66/66；双 DSH 版本四阶段真实 tgz 冒烟通过；Edge e2e 105/105（远端 GitHub Actions 因未 push 未触发） |
| MARKET-TRUST-01 | 完成 | `lib/catalog.js`（`resolveCatalogTarget` / `catalogTargetOf` / `targetFingerprint` / `riskStatusOf` / `parseRepoIdentity`）、`lib/index.js`、`lib/install-jobs.js`、`ui-market/lib/client.js` | 新增 `verify/install-trust.test.mjs`（13 项断言全过）；真机（0.4.1-alpha.1 与 0.4.0-rc.2）9/9 通过：未认证 401、跨站 403、宿主 `inspect` 核验真实 registry 包名版本、伪造 `spec:'left-pad'`/registry/URL 无效（实装目录里的 `@feiyang666/dsh-usage-plugin@1.18.0`）、`expected:{name,version}` 生效、目录版本变更后旧指纹返回 `409 target-changed`；非 owner 403（`owner-guard.test.mjs` 全绿） |
| MARKET-UPDATE-01 | 完成 | `client.js`（UpdatesPane 多选/全选/更新所选/已暂缓/查看项目）、`index.js`、`install-jobs.js` | 新增 `verify/update-plan.test.mjs`：5 选 2 仅执行 2；确认前 0 提交；目录版本变更 409、入队后已装版本被改动→执行前重读跳过（`skipped:true`、`target-changed`）；回装成功/失败不冒充成功；无 `updateBundle` 拒绝降级/卸载重装绕过；浏览器 105/105 |
| MARKET-UPDATE-02 | 完成 | 新增 `lib/update-snooze.js`（`market-update-snooze.json`） | 新增 `verify/update-snooze.test.mjs`（6 项全过）：2.1.0 暂缓、重启后仍生效、2.1.1 自动重新提醒、两个 profile 隔离、并发 30 笔写入不丢、损坏文件自愈、非 owner 拒绝、入口偏好不回归；失效规则先预览后确认；浏览器实测暂缓/恢复分组 |
| MARKET-HEALTH-01 | 完成 | 新增 `lib/health.js`（`market-op-summary.json`）、`GET /plugin-market/health`、`client.js` 按需体检卡片 | 新增 `verify/health-check.test.mjs`（5 项全过）：断网/坏包/停用/正常包/待重启/回装失败分类正确；读取失败 `verdict='unknown'` 不标全绿；摘要 50 条/30 天、拒绝路径/URL/token/日志、损坏安全退化；无后台循环扫描、零自动写操作；非 owner 403 |
| MARKET-EXPORT-01 | 完成 | 新增 `lib/inventory-manifest.js`、`GET /export-manifest` + `POST /compare-manifest`、`client.js` 迁移卡片 | 新增 `verify/export-manifest.test.mjs`（4 项全过）：`file:`/`link:`/凭据/查询参数/内网主机全标 `portable:false` 不泄漏；源 A 导出 → profile B 导入精确分 6 类；恶意/超限/重复/不支持 schema 拒绝；未授权拒绝；profile `package.json`/`cordis.patch.yml` 零改动 |
| MARKET-INDEX-01 | 功能完成；预构建包安全路径列阻断待决策 | 新增 `scripts/lib/format1-index.mjs` + `scripts/build-format1-index.mjs`、文档 `docs/INDEX-INTEROP.md` | 100 个核验样本 **100% 通过官方 `parseMarketIndex`**（扫描 165 条跳过 65 条无包名项，不补造发布日期/commit）；DSH 0.4.1-alpha.1 真机共存 **8/8 通过**：官方 Discover 与本市场客户端同时在模块图，单独关闭任一方另一方照常工作，官方 `pluginMarket.search` 读到 100 条，经官方 `pluginManager` + `expected` 从该索引核验并真实安装 `dsh-plan-note@0.1.2`（`application:'applied'`）。预构建 tarball 直接安装已显式关闭（阻断证据见 `docs/INDEX-INTEROP.md` §4）。 |

## 三、性能与包体对比（同机实测，Node v24.22.3）

### 1. 性能（20,050 条真实格式目录夹具，每项 30 次采样）

| 指标 | 基线 `7135b7e` p50 / p95 (ms) | 当前工作树 p50 / p95 (ms) | p95 变化 |
| - | - | - | - |
| 冷搜索（新 query 首次） | 17.077 / 32.130 | 17.456 / 31.870 | **-0.8%**（达标 ≤+10%） |
| 暖搜索（热缓存路径） | 22.148 / 33.032 | 21.756 / 33.105 | **+0.2%**（达标 ≤+10%） |
| 分类浏览/翻页 | 0.782 / 4.631 | 0.856 / 4.524 | **-2.3%** |
| 全新快照 `joinInstalled` | 72.233 / 100.413 | 81.053 / 107.476 | +7.0%（达标 ≤+10%） |
| 打开 Updates（`joinBundles`） | 0.261 / 0.962 | 1.072 / 2.743 | 绝对值 ~2.7ms（首次构建来源索引），后续内存调用 <0.1ms |

注：开发过程中曾因仓库匹配每 bundle 全表 filter 导致 `updatesOpen` 劣化至 6 秒，已通过预建 `repoPathKeys` Map 与 `parseRepoIdentity` 缓存修正为 2.7ms，66/66 离线测试同步复测通过。

### 2. 包体大小（隔离目录打包，不改动工作树版本）

| 指标 | 基线 1.5.0 | 当前开发态 1.5.0 | 增量 | 说明 |
| - | - | - | - |
| npm pack tgz 压缩大小 | 397,893 B | 442,787 B | **+44,894 B（+11.28%）** | 低于 50 KiB（51,200 B）上限，但高于基线 10%（39,789 B）——**预算更严线未达，需用户确认取舍** |
| pnpm pack tgz 压缩大小 | 399,737 B | 444,779 B | **+45,042 B** | 两包均含 `node_modules/dsh-market-ui`（已实测） |
| 客户端 `client.js` 原始大小 | 355,600 B | 400,748 B | **+45,148 B（+12.69%）** | 未引入任何新运行时依赖 |

- 开发态 1.5.0 双 pack SHA-256（供核对参考，非发布产物）：
  - npm：`1ac014b772dbdc3c8c4108aee769975cbfc0c11b9ca947c55fb5835e22590c94`
  - pnpm：`b9e0c2bd458e925bd93b893ab3a549122eaea989840c874c7e34ef57be4bd302`
- 隔离测试目录生成的 **2.0.0 候选**（打包后又经历少量注释/缓存优化，故此处列出的是当时验证通过包的哈希，最终发版须以发版 CI 产物为准）：
  - 候选 npm：442,785 B，SHA-256 `da9ada7a4a837f21d165c34ffb0607d3052215fa218969288dacf0f6f7c7fa1b`
  - 候选 pnpm：444,778 B，SHA-256 `499cda5aa2ee3278479735bd3dff3b691fc0501b99cf490563cfd2b6119b2f49`
  - 候选 `versionName=2.0.0`，`versionCode` 公式计算为 `2*10000+0*100+0 = 20000`。

## 四、回退路径与发版方案

- **本地回退**：所有改动都在独立 worktree 未提交，要完全回退只需 `git checkout -- .` 并删除新增的 untracked 文件（执行前需用户确认，本轮不执行）。
- **升级用户回退**：若正式 v2.0.0 发布后用户需退回 1.5.0，运行 `dsh plugin --profile <profile> add deepseek-harness-market@1.5.0` 并重启；新增的 `market-update-snooze.json` 与 `market-op-summary.json` 留在 profile 目录内，旧版 1.5.0 不读取它们，不影响运行。
- **正式发版流程（需明确授权后才执行）**：按 `docs/RELEASING.md` 显式指定 **major** 升档（`2.0.0`，不依赖 auto 判档，因 `Unreleased` 节和提交证据可能判为 minor），同步 `plugin-market/package.json`、`ui-market/package.json` 与 `dependencies['dsh-market-ui']` 为 `2.0.0`，将 CHANGELOG 的 `Unreleased` 节整理为 `## 2.0.0`，校验 `versionCode=20000`，一次性打 tag 并发布。

## 五、发布阻断 / 待用户决策清单（未擅自放行）

1. **预构建 tarball 直接安装未开放（按方案安全规则列为发布阻断，需你决定是否接受该范围）**：现有 `safeTarball()` 仅有 HTTPS 与后缀检查，目录数据不含 SHA-512 与大小信息，且 tarball 写死 URL 会让 profile 依赖脱离 registry 更新轨道。本版本已在 `/install` 显式拒绝 `target.kind === 'tarball'`（`400` 并指引作者发布页），未绕过。替代方案已实施（npm 走 registry 精确版本 + `expected`；Git 走完整 commit）。**需确认**：是否接受 v2.0.0 以「关闭 tarball 直接安装」形态发布，还是要求补齐 SHA-512/重定向校验后再开放？
2. **包体预算超基线 10% 更严线**：压缩增量 +44,894 B（11.28%）低于 50 KiB 上限但超出 10% 线约 5.0 KB。未通过砍功能或无证据放宽规则处理，**需你裁定**：接受该体积增量，或指定要精简的模块/文案？
3. **远端 CI 未运行**：按纪律未授权 commit/push，因此当前 SHA 的 GitHub Actions `gate` + 双 `host-smoke` 尚未在远端 CI 复跑；本地等效门禁（`release.ps1 -LocalOnly`、固定 pnpm 12.14.0、双真实宿主冒烟、真实 Edge E2E）已全部通过。
4. **尚未执行升版与发布**：保持 1.5.0 冻结，等待你的发版授权。
