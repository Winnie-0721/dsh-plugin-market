# 官方插件索引互通与预构建包安全说明（MARKET-INDEX-01）

> 版本冻结期开发文档（研发版本保持 1.5.0，目标发布版 v2.0.0）。

## 1. 官方 Custom plugin indexes（format:1）与本市场的定位

DSH `0.4.1-alpha.1` 自带可选的官方「自定义插件索引」能力（npm 包 `@deepseek-ai/dsh-experimental-plugin-market-bundle`）：

- 挂载两个 Cordis 行：`plugin-market`（后端服务 `pluginMarket`，模块名 `@deepseek-ai/dsh-plugin-market`）与 `ui-plugin-market`（Web Plugins 页的 Discover 页签，模块名 `@deepseek-ai/dsh-client-ui-plugin-market`）。
- 本市场的两行分别是 `plugin-market-backend`（模块 `deepseek-harness-market`）与 `plugin-market-ui`（模块 `dsh-market-ui`），行 id、模块 id、页面面板都不同，互不接管。
- 官方默认不预装任何索引源、不自动启用；本市场不自动开启它、不写它的配置。

## 2. 社区目录与 format:1 的关系（实测发现）

社区目录 npm 包 `dsh-plugin-catalog`（CC0-1.0 许可）除了 `plugins.json`（18,557 条社区条目）外，**已附带官方 format:1 文件 `index.json`**（实测其中 9,643 个插件条目全部通过官方 `parseMarketIndex` validator）：

```
https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json
```

因此如果用户只想让官方 Discover 浏览同一份社区目录，直接在官方「设置 → 插件市场索引 / Index sources」里添加上面这个 URL 即可（零额外构建、与官方格式严格同步）。本市场的差异化仍是开箱即用的社区目录、检索、可控更新与风险可解释，不重复造索引管理器。

## 3. 本市场提供的 format:1 转换器（`scripts/lib/format1-index.mjs`，纯生成工具，不占运行时包体）

用于将社区目录快照转换为独立静态 `format:1` JSON 文件（例如自托管内部镜像子集）。脚本：

```bash
node scripts/build-format1-index.mjs \
  --input plugins.json \
  --upstream-index index.json \
  --target-plugins 100 --limit 100000 \
  --out custom-index.json \
  --validator-module <@deepseek-ai/dsh-plugin-market-index/lib/types/index.js>
```

### 数据转换纪律（不补造任何缺失事实）

| 字段 | 转换规则 | 缺数据时的处理 |
| - | - | - |
| `name` | 条目的 `npm` 规范化包名（须为合法 npm 包名） | 跳过（`no-package-name`），不拿 owner/name 冒充包名 |
| `versions[].version` | 精确 SemVer（可带 `v` 前缀归一） | 跳过（`no-exact-semver`） |
| `versions[].publishTimestamp` | 上游 format:1 `index.json` 中同源精确版本的已核验 Unix 秒时间戳（或显式给出的 `publishTimestamp`） | 跳过（`missing-publish-timestamp`）——**绝不拿 `added` 日期或当前时间冒充发布时间** |
| `source.type='npm'` | 仅当条目明确声明了对应 `npm` 字段 | 无 `npm` 字段时不假装成 npm 包 |
| `source.type='git'` | 必须是完整 40 位小写 commit SHA + 规范 `https://host/owner/repo`（不带 `.git`、`#`、`?`）+ 可选合法 `path` | 可变分支/tag 跳过（`unpinned-git-commit`） |
| `engines.dsh` | 仅透传条目明确声明的 DSH semver range | 缺省 `{}`（不虚构兼容范围） |
| `metadata.categories` | 只引用 `metadata.categories` 中已声明的分类 id | 未声明则不填 category |

实测：对 `dsh-plugin-catalog` `2027.101.44718`（18,557 条目录）顺序扫描前 165 条，得到 **100 个通过官方 validator 的核验插件**（其余 65 条因无 `npm` 包名而跳过），100% 通过 `parseMarketIndex`。

## 4. 预构建包（tarball）安装路径：安全阻断（待用户决策）

研发方案要求：预构建包安装必须验证产物与目录同仓库/同版本/同包身份、每一跳重定向、完整性（SRI/SHA-512）与大小限制，并确认宿主安装后可正常更新/回装；无法满足时列为发布阻断，由用户决定是否调整范围。

### 现状证据（代码审计结论）

1. `plugin-market/lib/catalog.js` 的 `safeTarball(value)` 仅检查 `protocol === 'https:'` 且路径以 `.tgz` / `.tar.gz` 结尾，**没有大小上限、SHA-512 integrity 校验、重定向目标白名单或包内 manifest 核对**。
2. 社区目录的 `tarball` 字段常指向 GitHub Releases 的自动重定向地址（跳转对象存储），且许多条目 `tarball` 的 URL 文件名与实际包名不一致（示例：`dsh-companion-lab-0.8.0.tgz` 属于 `https://github.com/albumsean441-lang/psyche-core`）；预构建包若写死 URL 还会让 profile 依赖脱离 registry 更新轨道（宿主 `bundle.update` 判为不可更新）。
3. 因此本版本**显式拒绝任何 tarball 预构建包经市场 `/plugin-market/install` 直接安装**（返回 `400 not-in-catalog`，提示去作者 Release 页或官方插件管理器安装），正常 npm registry 安装仍走精确版本 + 宿主 `expected` 保护。

### 替代方案与待决事项

- **替代方案（本轮已实施）**：预构建包仅展示作者链接/在来源核验后作为参考，不开放市场内直接安装 tarball；npm 条目走官方 registry 轨道；Git 条目走钉完整 commit 的官方 `updateBundle` / 安装轨道。
- **若坚持在 v2.0.0 开放预构建包安装**：需要先由上游目录提供每个 tarball 的 SHA-512 完整性哈希、固定签名来源和明确的包名/版本映射，并在宿主侧实现逐跳重定向白名单、字节数上限、下载后 SHA-512 比对再交给 `installBundle`（带 `expected`）。这些超出纯客户端/目录现有数据可证明的范围，**本轮未开放，留待用户决定是否纳入后续版本**。

## 5. 使用步骤（给想同时使用官方 Discover 的用户）

1. 确认 DSH 为 `0.4.1-alpha.1` 或更新版本。
2. 在官方「插件」页安装实验包 `@deepseek-ai/dsh-experimental-plugin-market-bundle`（它会新增「Discover」页签与 `plugin_market` 只读查询工具；默认关闭、不会替换本市场）。
3. 在索引源里添加上述 `https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json` 或你自托管的 format:1 JSON URL。
4. 安装插件仍由官方 `pluginManager` 执行兼容性检查、构建脚本审批与文件锁，与本市场互不干扰。
