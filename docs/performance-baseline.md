# 统一外壳包体与启动资源

## 第 1 批 · 窗口手势原生化

在 `codex/macos-deep` 的干净 HEAD `25bdbed` 和同一提交上第 1 批的未提交工作树分别运行 `npm run build`、`npm run report:startup`。环境为 Node.js `v24.22.1`、npm `10.9.4`、Vite `8.3.4`。下表以字节（B）计，JS 和 CSS 逐文件 gzip 后求和，`dist/` 统计原始大小。

| 分组 | 改动前 | 改动后 | 净回收 | 原门禁上限 | 改动后余量 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Initial JS | 58,802 | 58,800 | 2 | 61,952 | 3,152 |
| 全部 JS（含 Initial） | 201,473 | 187,151 | 14,322 | 204,800 | 17,649 |
| CSS | 45,108 | 45,105 | 3 | 65,536 | 20,431 |
| `dist/` 总产物 | 1,681,481 | 1,633,740 | 47,741 | 4,194,304 | 2,560,564 |

用原生 Pointer Events 替换 InteractJS 后，全部 JS 净回收 **14,322 B**，比本批 10,000 B 目标多 4,322 B。Initial JS 距本批上限 58,902 B 还有 102 B。右下角缩放手柄复用全部手柄的定位和触控声明，CSS 原始大小从 226,035 B 降至 225,999 B。构建预算未调整。

`window-manager` 脚本的 gzip 从 29,607 B 降至 15,286 B，已计入全部 JS。静态检查确认入口动态导入 `window-manager`，后者动态导入 `tool-window`。两个分块均在首屏静态依赖之外。此次本地环境未能启动 Playwright 预览服务器和 Chromium，浏览器实际请求时序、原生指针捕获和多视口截图仍待验证。

## 历史基线（统一外壳阶段 6）

测量使用 `codex/macos-unified` 分支上基于 `47ba6f1` 的未提交工作树，Node.js `v24.22.1`、npm `10.9.4`。先运行 `npm run build`，再对同一份 `dist/` 运行 `npm run report:startup`。核心包体和 MV3 结构检查通过。

| 核心产物 | 原始字节 | 计入预算的字节 | 上限（B） | 剩余（B） |
| --- | ---: | ---: | ---: | ---: |
| initial JS（gzip） | 162,004 | 58,791 | 61,952 | 3,161 |
| 全部 JS（gzip，含 initial） | 564,379 | 203,016 | 204,800 | 1,784 |
| 全部 CSS（gzip） | 194,386 | 39,834 | 65,536 | 25,702 |
| `dist/` 总产物（原始大小） | 1,646,587 | 1,646,587 | 4,194,304 | 2,547,717 |

复用该构建生成 `dist-web/`，网站静态产物检查通过。PWA 引导脚本 gzip 为 483 / 512 B，网站新增 JS gzip 为 10,225 / 16,384 B，网站总大小为 1,674,480 / 4,194,304 B。

`npm run benchmark:launcher` 使用 500 个快捷入口、20 个工作区、20 个文件夹和 12 个查询，采样 40 轮。结果一致性检查通过。每批查询的 p50 / p95 分别为原实现 12.283 / 13.580 ms、索引查询 1.076 / 1.548 ms。单独构建索引为 0.716 / 1.053 ms。耗时只用于本地诊断。

本轮未运行 Playwright。请求时序、浏览器离线更新、扩展交互和[多视口截图矩阵](macos-desktop-design.md)仍待验收。

## 分块与测量范围

`shared-icons` 包含启动器图标映射和本地渲染器。`browser-widgets` 包含浏览器概览、书签预览和可选资源监听逻辑，浏览器 API 适配器仍在 `browser-data`。`weather` 合并天气面板、概览和共用依赖。下载同组代码不会挂载其他视图或触发额外授权。

[Vite 配置](../vite.config.ts)将菜单栏、桌面图标和 Dock 合并为 `mac-shell`。Launchpad 网格、Spotlight、窗口管理器和工具窗口分别使用 `launchpad`、`spotlight`、`window-manager` 和 `tool-window`。独立提取的样式使用相同的分块名前缀。桌面事务检查使用独立的 `desktop-transactions`。

默认桌面、旧偏好直接展开 Launchpad、恢复已有窗口这三种启动路径会请求不同的模块。`initial JS` 只统计 HTML 中的模块入口和预加载脚本，已包含在全部 JS 中。实际请求时序由[生产分包用例](../e2e/production-chunks.spec.ts)单独验证。

## 历史基线（P1-1）

基线提交为 `6da0d51471fb1cc44d164af4c9336e55eaa04822`（`codex/optimization`）。在 Linux x64、Node.js `v24.22.1`、npm 10.9.4、Vite 8.3.4 下执行 `npm run build`，原包体和 MV3 门禁通过。对同一份 `dist/` 连续读取两次，JSON 逐字节相同，共 43 个 JS、7 个 CSS 文件。未测浏览器请求量或加载耗时。

> 下表保留旧版分组。移除 Swiper 后，`npm run --silent report:startup -- --json` 的 `summary.javascript` 汇总全部 JS（含首屏），上限 204,800 B。跨版本比较全部 JS 时，应将旧报告的 `nonSwiper` 与 `swiper` 相加。

### 旧版实测结果

单位均为字节（B）。余量等于 gzip 预算减去实测 gzip，负数表示超出预算。

| 分组 | 原始 | gzip | gzip 预算 | 剩余 |
| --- | ---: | ---: | ---: | ---: |
| initial JS | 168,621 | 61,077 | 61,952 | 875 |
| non-Swiper JS | 557,837 | 202,346 | 204,800 | 2,454 |
| Swiper JS | 90,826 | 26,990 | 30,720 | 3,730 |
| CSS | 187,413 | 36,661 | 65,536 | 28,875 |

本次 `dist/index.html` 的引用如下。

- 模块入口为 `./assets/index-B6ZWzqp8.js`，是本次 initial JS 的唯一文件，已计入 non-Swiper JS。两行不能相加。
- `modulepreload` 清单为空。运行时的动态导入仍可能在首页加载。
- 样式表为 `./assets/index-Cm-hyxsB.css`，原始 147,262 B，gzip 27,704 B。表中 CSS 包含所有样式文件，包括 Swiper 样式。

<details>
<summary>全部 50 个文件的实测明细</summary>

| 相对 dist/ 的路径 | 原始 B | gzip B |
| --- | ---: | ---: |
| `assets/BookmarksSummaryWidget-BQoKYYE8.js` | 487 | 336 |
| `assets/ClockWidget-9aQtBNoc.js` | 922 | 549 |
| `assets/CommandPalette-BuQMPkJF.js` | 7,732 | 3,478 |
| `assets/DesktopWindows-Di8pKAUm.js` | 85,811 | 27,124 |
| `assets/HomeWidgetShelf-B2cekt8m.js` | 3,421 | 1,494 |
| `assets/HomeWorkspaceTabs-4egrsQiL.js` | 10,791 | 3,843 |
| `assets/LauncherSearchResults-DJ1K9NOz.js` | 6,430 | 2,935 |
| `assets/NewsSummaryWidget-CLaB0s24.js` | 7,345 | 3,146 |
| `assets/SearchBar-JGVXKhPN.js` | 7,693 | 3,221 |
| `assets/SelectField-BkAPuwS-.js` | 711 | 482 |
| `assets/ShortcutGrid-Ke83vHoN.js` | 18,399 | 7,111 |
| `assets/ToolWindow-CF8tosNT.js` | 1,457 | 727 |
| `assets/WeatherPanel-BuVLrHdd.js` | 7,436 | 3,167 |
| `assets/WeatherSummaryWidget-PKhuIoPV.js` | 4,085 | 1,825 |
| `assets/browser-data-BilIE_Rb.js` | 3,807 | 1,415 |
| `assets/browser-tools-BCRIAqXI.js` | 15,428 | 5,539 |
| `assets/browser-widgets-ipn_h04S.js` | 6,859 | 2,492 |
| `assets/calendar-GC8V-CTy.js` | 408 | 269 |
| `assets/concurrentState-BLQiLqD4.js` | 3,038 | 1,261 |
| `assets/desktop-shell-BV4dMIYh.js` | 16,065 | 6,066 |
| `assets/desktop-transactions-B5d1vGJU.js` | 7,435 | 3,058 |
| `assets/desktopOperations-DAWNgIZJ.js` | 3,531 | 1,504 |
| `assets/focusTimer-BEn6Ysbe.js` | 1,001 | 446 |
| `assets/home-menus-C9tmFKh0.js` | 12,846 | 5,151 |
| `assets/images-SN4o-bo9.js` | 2,959 | 1,507 |
| `assets/index-B6ZWzqp8.js` | 168,621 | 61,077 |
| `assets/launcherIcons-DXWXD59f.js` | 288 | 221 |
| `assets/local-editors-B9T3z2xN.js` | 17,532 | 6,316 |
| `assets/local-tools-BfndTeWP.js` | 23,822 | 8,172 |
| `assets/local-widgets-CVydE1Nc.js` | 8,379 | 3,423 |
| `assets/registry-C5BNaCFz.js` | 6,486 | 1,960 |
| `assets/rolldown-runtime-DK3Fl9T5.js` | 158 | 154 |
| `assets/settings-tools-BT8mOv6I.js` | 65,561 | 21,134 |
| `assets/shared-icons-BmLxI3H7.js` | 11,275 | 3,658 |
| `assets/swiper-vendor-paUF240N.js` | 90,826 | 26,990 |
| `assets/themeEditorData-BM3RhZI6.js` | 273 | 223 |
| `assets/translation-Cszm1fhj.js` | 220 | 197 |
| `assets/useOptionalBrowserResource-JWsUzjfM.js` | 1,171 | 571 |
| `assets/wallpaperRotation-C8xoG6Jx.js` | 566 | 361 |
| `assets/weatherPermissions-CkNX_f3_.js` | 2,549 | 1,341 |
| `assets/widgetRegistry-DE3ocyh9.js` | 4,289 | 1,494 |
| `assets/workspace-recovery-e35AH2xc.js` | 10,358 | 3,723 |
| `assets/workspaceBackup-DTt3upMS.js` | 192 | 175 |
| `assets/DesktopWindows-C2RqD1m1.css` | 19,172 | 3,846 |
| `assets/ToolWindow-D57M8E8z.css` | 94 | 104 |
| `assets/desktop-shell-DuKu3J2a.css` | 6,698 | 1,745 |
| `assets/index-Cm-hyxsB.css` | 147,262 | 27,704 |
| `assets/local-tools-DR9421G-.css` | 114 | 123 |
| `assets/settings-tools-DVeKQ8LQ.css` | 8,818 | 1,955 |
| `assets/swiper-vendor-OhuIpppK.css` | 5,255 | 1,184 |

</details>

## 复跑与比较

在仓库根目录使用锁文件对应的依赖和相同的 Node.js 版本。报告只读取已有产物，切换提交或修改源码后先重新构建。以下命令适用于包含报告脚本的工作树。

```sh
npm run build
npm run report:startup
node scripts/report-startup-assets.mjs --json > /tmp/inftab-startup-a.json
npm run --silent report:startup -- --json > /tmp/inftab-startup-b.json
cmp /tmp/inftab-startup-a.json /tmp/inftab-startup-b.json
```

`cmp` 无输出且退出码为 0 表示两次结果完全相同。通过 npm 导出 JSON 时使用 `--silent`，避免混入 npm 的命令提示。报告中的 `gitSha` 来自运行时本地 HEAD（不可用时为 `null`），无法证明产物与工作树一致。两次读取相同也不能证明独立构建可复现。

后续 P2 批次保留各次 JSON，按 `summary` 中同一分组的 `gzipBytes` 计算变化量，再对照 `indexHtml` 和 `chunks` 定位新增引用或体积变化。文件名包含构建哈希，跨提交比较时要核对模块是否拆分或合并。

## 计量口径与限制

- [现有门禁](../scripts/check-bundle-size.mjs) 无导出，导入即执行检查并打印结果。[报告](../scripts/report-startup-assets.mjs) 独立复现其匹配规则和预算，递归读取 `dist/`，逐文件对原始字节调用 Node.js 默认 `gzipSync` 后求和。门禁更新时需同步核对报告。报告不参与 `verify`，超额只显示负余量，正式判断仍由原门禁执行。
- initial JS 取 HTML 中 `script[type="module"][src]` 和 `link[rel="modulepreload"][href]` 的双引号引用，解析为文件路径后去重。清单保留原引用。每个 chunk 的 `initial` 标记表示是否计入此组。未递归追踪依赖，也未把样式表计入 JS。
- 旧版门禁将文件名匹配 `^swiper-vendor-[\w-]+\.js$` 的唯一 JS 单列为 Swiper，其余 JS 计入 non-Swiper。此处未统计 `dist-web/` 额外的 PWA 脚本。
- 静态 gzip 不能直接换算为浏览器传输字节。实际响应压缩算法和级别、HTTP 头、缓存命中、Service Worker 及运行时导入都会影响结果。Vite 构建日志的取整值不用于计算余量。

## 统一外壳待测浏览器场景

以下各场景的请求数、实际传输字节和耗时均待实测。复测时应分别记录冷缓存和热缓存，固定浏览器版本、偏好与数据，并注明 Service Worker 状态。

- 默认桌面首次打开与刷新，关闭时钟或启用常驻搜索和小组件后的启动。
- 首次打开 Launchpad、Spotlight、Finder 和系统设置，再次打开以及刷新恢复窗口。检查紧凑布局切换后是否重复请求同一分块。
- Pages 子路径下的网页、PWA 离线缓存命中、MV3 新标签页。

## 历史记录（2026-12-27 旧版首页请求实测与 P2 判定）

方法：`vite preview` 提供 `dist/`，Chromium 打开默认经典首页，空闲 6 秒后统计 `/assets/` 请求，逐文件 gzip 求和。

| 指标 | P2-1 前 | P2-1 后 |
|---|---:|---:|
| 首页资产文件数 | 19 | 12 |
| 首页资产 gzip 合计 | 170,770 B | 140,565 B |

P2-1 前，自动备份检查动态导入的 `backupHistory` 被分入 `settings-tools` chunk，未打开设置即下载设置包 21,221 B 及其 CSS、恢复包。隔离 `backup-history`（1,476 B）并延迟加载解析器后，自动备份额外下载降至 1,476 B。

同日其余 P2 判定仅适用于当时的共享虚拟机环境。

- P2-2 不触发：`benchmark:launcher` 索引路径 p95 1.58 ms/批。
- P2-3 不触发：合成 2000 入口、500 篇大笔记、1000 待办时 Spotlight 查询 p95 约 12~17 ms，未明确超过帧周期阈值。
- P2-4 不触发：无可复现的拖拽、粒子或桌面运行时长任务证据。
