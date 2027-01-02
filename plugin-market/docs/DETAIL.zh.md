# 插件市场

在 DeepSeek Harness 的「插件 → 插件市场」中浏览、搜索、安装和更新社区插件。

## 功能概览

- **发现**支持搜索插件名、包名、作者或描述。按分类和安装来源筛选，搜索默认按相关性排序。卡片显示来源、兼容范围和安装状态。
- **插件详情**列出介绍、作者、版本、更新日志或发布页、安装来源和扫描结果。先核对这些信息，再点「安装」并确认目标。缺少兼容范围时会提示待确认。
- **可更新**显示当前版本、目标版本和更新原因。可逐条、勾选或全部更新，也可暂缓某个版本。完成后在本次更新结果里核对已安装版本，留意待重启或回装提示。
- **管理工具**位于市场右上角，提供只读体检、清单导出和导入比对。
- **插件 → 我的**由 DSH 管理启用、停用、配置和卸载。
- **安装队列**：安装是异步作业，不用等一个装好再去装下一个；界面显示正在装与排队中的条目，排队中的可以取消。
- **如实的重启提示**：需要重启才生效的改动由宿主记账，刷新页面也不会丢；`dsh web` / CLI 下提供「重启 DSH」按钮，桌面端则需关闭窗口再重新打开。
- **独立侧边栏入口**默认关闭，可在市场详情页的设置卡里开启。

## 它怎么工作

- **host 半**：注册一条前缀路由，负责目录抓取、缓存、重试、校验与自更新下载；浏览器不直接访问网络或文件系统。目录源以 npm 镜像优先、官方源兜底（可用 `DSHM_NPM_MIRROR` / `DSHM_REGISTRY_URL` 覆盖）。
- **客户端**使用单文件 `ui-market/lib/client.js`，显示「发现」与「可更新」两个页签，文案跟随宿主语言。
- **热挂载**：刚安装好的纯 `id`/`name` 补丁插件可当场生效，不用重启；升级永远需要重启后生效。

## 注意事项

- 只允许安装目录内的插件；目录条目带 `dist.integrity` 时必须校验通过才使用。
- 安装、卸载、启用、停用只走宿主 `pluginManager`，与 `dsh plugin` 命令同一条路径、同一套构建脚本审批规则。
- 写操作只接受同源 POST（64 KiB 上限），不拿 GET 改状态；市场拒绝卸载自己。
- 自更新的信任锚是清单哈希（路径形状 + `sha256` + 产物自证），可挡损坏与截断，但挡不住「清单与产物一起被替换」，不冒充独立签名。
- 宿主缺少 `pluginManager` 服务时降级为只读浏览；缺少 `layout` 服务时入口不可用。
- 若某个版本的宿主没有安装所需接口，市场会如实报告失败原因，不会假装成功。

## 更多信息

完整说明（安装方法、界面速览、数据来源、安全边界、开发与验收）见 [README.zh.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/plugin-market/README.zh.md)；英文版见 [README.md](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/plugin-market/README.md)。

[设计与接口契约](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/API-CONTRACT.md) · [发布规则](https://github.com/Winnie-0721/dsh-plugin-market/blob/main/docs/RELEASING.md) · [问题反馈](https://github.com/Winnie-0721/dsh-plugin-market/issues)
