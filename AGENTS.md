# Inftab AI 开发指南

> 本文件是当前执行规范，面向接手仓库的维护者与 AI 编程助手。
> 历史交接记录完整保存在 [`docs/archive/agents-history-2026-11.md`](docs/archive/agents-history-2026-11.md)。
> 归档中的候选分支、旧 CI 成绩和旧预算不代表当前状态。

## 1. 项目定位与技术边界

- Inftab 是本地优先的 Infinity New Tab 前端重建。
- 经典首页保留「雾林 · 轻透」视觉，并提供 V2 桌面模式、窗口、Finder、Spotlight 和 Dock。
- `reference/legacy-mirror/` 只用于行为、资源和视觉对照，不是生产代码入口。
- 项目使用 Vue 3、TypeScript、Vite 8、Vitest、Playwright、`@lucide/vue` 和 npm。
- 推荐 Node.js 24 LTS，实际版本要求以 `package.json` 的 `engines` 为准。
- 网站和 Chrome Manifest V3 新标签页扩展各自使用本地存储，不能假定两者共享数据。
- `npm run build` 生成核心应用和扩展的 `dist/`。
- `npm run build:web` 在核心构建后生成 GitHub Pages 网站的 `dist-web/`。
- `dist-web/` 额外包含受控的 PWA 外壳，不能把网站专属脚本挪进核心扩展预算来绕过门禁。
- PWA、主题编辑和配置迁移均已在 main 的生产代码中。
- 网站默认不启用 PWA，也默认隐藏时钟和常驻搜索栏。
- 已有用户显式偏好必须保留，默认值变化不能重置用户数据。

## 2. 接手流程

1. 先执行 `git status --short --branch`、`git branch --show-current` 和 `git log -1 --oneline`。
2. 以实际工作树、分支和 HEAD 为准，不使用旧交接文件中的提交、PR 或 CI 结果替代当前证据。
3. 根据改动路径查看可用的本地检查和 `.github/workflows/`。
4. 网络或 GitHub 不可用时，明确记录限制，不编造远程结论。
5. 先读相关源码、测试和文档，再做最小改动。
6. 涉及数据、权限、导航、桌面事务或 PWA 时，运行对应专项验证。
7. 交付时区分已修改、已提交、已合并、已部署和已验收。
8. 文档批也要报告实际运行的检查和未运行的检查。

## 3. 模块导航

| 位置 | 责任与入口 |
| --- | --- |
| `src/main.ts`、`src/App.vue` | 启动、经典首页组合、模式切换、浮层和业务协调 |
| `src/composables/` | 本地工作台、存储并发、首页布局与导航、拖动、粒子和可选浏览器资源 |
| `src/composables/useShortcutPager.ts` | 首页三页窗口、触控预览、动画中断和翻页焦点恢复 |
| `src/composables/useStoredState.ts` | localStorage 读写、180 ms 防抖、跨标签事件、冲突保护和 flush |
| `src/composables/concurrentState.ts` | 普通记录、字符串数组和有 ID 记录的并发合并 |
| `src/data/` | 领域类型、默认值、清理与校验、备份、恢复历史、搜索、权限和 URL |
| `src/data/dockDrop.ts` | Dock 拖放结果契约、容量判断、同项移动和用户可读结果 |
| `src/components/` | 首页网格、工作区、Dock、设置、工具面板和表单 |
| `src/components/lucideIcons.ts` | 本地图标渲染适配层，不把整套 Lucide 运行时拉入首屏 |
| `src/plugins/` | 受信任的面板与小组件 ID、注册表、路由和懒加载 |
| `src/desktop/` | V2 桌面外壳、窗口管理、Finder、Spotlight、操作历史、几何和事务恢复 |
| `src/styles/`、`public/` | 语义令牌、经典与桌面样式、本地壁纸、图标和搜索引擎资源 |
| `scripts/` | 构建、MV3/PWA 产物门禁、包体检查和诊断 |
| `scripts/report-startup-assets.mjs` | 按门禁匹配规则报告启动资源、分组 gzip 和预算余量 |
| `e2e/`、`e2e-extension/` | 网站、生产构建、稳定浏览器、PWA、桌面和扩展流程验证 |

- 新增内置功能必须经过对应注册表、清理器、备份解析、并发合并和测试。
- 不要把业务逻辑重新堆回 `App.vue`。
- 注册表只执行仓库内受信任的模块，不执行远程插件代码。

## 4. 数据契约与保护边界

- 保持现有 `inftab.*.v1` 键和 JSON 兼容。
- 核心键包括 `preferences`、`shortcuts`、`folders`、`launcher-order`、`home-workspaces`、`active-home-workspace`、`todos`、`habits`、`countdowns`、`notes`、`custom-search-engines`、`active-note`、`weather-city` 和 `focus-timer`。
- 旧的 `inftab.weather-city` 读取兼容仍需保留。
- 工作台备份格式固定为 `{ format: "inftab-workspace", version: 1 }`。
- 新字段应可选，缺省和显式清除要区分，不能因版本号变化重置用户数据。
- 主题交换文件是受控的 `inftab-theme` v1，只允许规定的颜色和数值。
- 主题交换文件不得接受 CSS、脚本或任意对象扩展。
- 常规集合最多 500 项，工作区最多 20 个，Dock 最多 24 个入口。
- 嵌套文件夹最多 8 层，标签最多 12 个，网页 URL 最多 2048 个字符。
- 恢复历史最多 7 条、总计 24 MiB，单个快照最多 8 MiB。
- 主题文件最多 16 KiB，Netscape 书签 HTML 最多 5 MiB。
- 具体字段上限以 `src/data/sanitize.ts`、`src/data/backup.ts` 和对应常量为准。
- 本地写入由存储适配器统一处理，普通编辑防抖 180 ms。
- 页面隐藏、离开或作用域销毁时要尝试 flush 待写入数据。
- localStorage 多键写入不是原子事务，不能宣称强一致或断电保证。

### P0 数据保护语义

- 启动时损坏或不可读的键不得被默认值回写。
- 损坏的跨标签事件不得把有效编辑变成清空。
- 没有可用基线的外部更新不能覆盖待保存的本地编辑。
- 外部删除或 clear 在本地冲突未恢复时不得抹掉未提交编辑。
- 合并失败时禁止覆盖外部数据，并提示用户先导出备份。
- 存储写入失败要保留内存编辑和待写标记，不能静默丢弃。
- 双方都改动同一字段时外部版本优先，未冲突的本地字段仍可合并。
- 主题配色对象按完整对象处理，不能逐字段合并出无效对比度。
- 入口、文件夹、Dock、排序和工作区归属要一起校验。
- 跨工作区移动要解除旧文件夹引用，工作区嵌套归属冲突要拒绝安全恢复。
- 删除、批量移动、配置迁移和重要恢复操作先保存恢复点，再检查并发变化。
- `inftab-backup-history` 只保存本机恢复点，不等于跨设备备份。
- V2 桌面事务使用独立 IndexedDB 意图记录，恢复采用 compare-before-replay。
- 发现未知值或更新后的值就拒绝覆盖，并要求用户导出备份。
- `workspaceJournal.ts` 是事务基础设施，不是已经接入生产的全量 ACID 存储后端。

## 5. 安全与隔离约束

- MV3 的书签、历史、当前标签页、常用网站、剪贴板和联网功能均使用可选权限。
- 只在明确功能操作时申请精确权限或主机来源，不扩大默认权限。
- 权限撤销后，候选数据、监听器和过期异步结果必须立即失效并清除。
- 网站不假定存在 Chrome API，网站版本要保留功能不可用说明。
- 天气和 Hacker News 只在用户启用后联网，扩展还要经过相应精确主机权限。
- 禁止远程 JavaScript、任意 CSS、未经审查的插件代码和动态执行远程内容。
- JSON 与 Netscape HTML 导入先解析、校验、预览、确认。
- 入口 URL 只接受安全 HTTP(S)，拒绝脚本协议、凭据和不安全主机。
- 导入要去重并受容量保护，不能执行导入文件中的 HTML 脚本。
- 图片和壁纸处理不能把用户数据隐式发送到网络。
- PWA 只在 HTTPS 或 localhost 的网页作用域可用，默认关闭。
- Service Worker 只缓存构建清单中同源、逐文件 SHA-256 校验通过的静态资源。
- PWA 不缓存用户数据、任意网络请求、搜索结果或扩展清单。
- 更新不强制 `skipWaiting`，停用只清理当前应用缓存，不删除本地工作台数据。
- MV3 `dist/` 不注册网站 Service Worker，网站和扩展保持独立隔离。

## 6. 性能预算

生产构建门禁由 `scripts/check-bundle-size.mjs` 执行。

| 分组 | gzip 预算 |
| --- | ---: |
| initial JavaScript | 60.5 KiB |
| 全部 JavaScript（含 initial） | 200 KiB |
| CSS | 64 KiB |
| 总产物 | 4096 KiB |

- PWA 网站额外预算由 `scripts/check-pwa-build.mjs` 执行，bootstrap 512 B、网站新增 JavaScript 16 KiB、完整网站 4 MiB。
- `npm run report:startup` 使用与门禁一致的匹配规则输出逐文件和分组余量。
- 当前基线余量很小，尤其是 initial 和全部 JavaScript 分组。
- 修改后必须重新构建并查看实际字节，不提高预算。
- 全部核心 JS 逐文件 gzip 后求和，不排除新脚本，也不为第三方分包追加额度。
- 报告中的余量使用实际字节，不能用取整后的 KiB 替代门禁结果。

## 7. 验证入口与七个工作流

常用入口是以下命令。

```sh
npm run check
npm test
npm run build
npm run verify
npm run report:startup
npm run benchmark:launcher
```

- 数据专项使用 `e2e/data-management.spec.ts`、`e2e/layout-editor.spec.ts`、`e2e/storage-recovery.spec.ts`、`e2e/workspace-journal.spec.ts` 和 `e2e/desktop-storage.spec.ts`。
- UI 专项使用 `e2e/visual-system.spec.ts`、`e2e/accessibility.spec.ts`、`e2e/ui-refinements.spec.ts`、`e2e/workspace-switcher.spec.ts` 和桌面场景。
- PWA 专项使用 `e2e/pwa-offline.spec.ts`、`e2e/pwa-update.spec.ts` 和 `e2e/production-chunks.spec.ts`。
- 正式里程碑还要运行稳定浏览器、生产构建和 MV3 扩展流程。

| 工作流 | 职责 |
| --- | --- |
| `CI` | 类型、单元/组件回归、生产构建、核心包体、MV3 结构和 PWA 产物检查 |
| `Focused data validation` | 备份、清理、工作区归属、布局、恢复和桌面事务数据场景 |
| `Focused UI validation` | 视觉、无障碍、浮层焦点、首页导航、主题和桌面交互场景 |
| `Focused PWA validation` | 网站构建、PWA 离线/更新、生产懒加载、扩展隔离和预算 |
| `Launcher sustained validation` | 首页网格、Dock 和导航的持续输入压力场景 |
| `Release validation` | 完整 Chromium、稳定 Chrome/Edge、生产构建和 MV3 发布前验收 |
| `Deploy to GitHub Pages` | 构建 `dist-web/` 并部署 Pages，属于网站预览部署 |

### 验证判定

- `npm run verify` 只代表当前工作树通过类型、测试、生产构建和资源门禁。
- `npm run report:startup` 只读取现有 `dist/`，修改源码后必须先重新运行构建。
- `test:e2e:production:built` 需要已有网站构建，不能把开发服务器结果当作生产结果。
- `test:e2e:extension:built` 使用当前 `dist/` 和隔离的浏览器配置，权限默认关闭要保留断言。
- 数据专项应覆盖恢复点、损坏输入、并发编辑和桌面事务，不得只运行普通首页流程。
- PWA 专项应覆盖默认不启用、完整性失败、旧标签页保护、停用清理和扩展隔离。
- UI 专项应覆盖焦点、窄屏、触控、减少动态效果和主题切换的真实交互。
- 性能报告要记录构建提交、Node 版本、实际字节和未覆盖的浏览器场景。
- 浏览器场景未运行时不能宣称跨浏览器、真机或正式发布已经验收。
- 文档批可只做结构与链接检查，但最终报告要明确没有运行的生产检查。

## 8. Git、提交与文档

- 提交标题使用中文，保持一个独立目标对应一个可回退的提交或 PR。
- 禁止强推、覆盖他人改动或把不相关重构混入功能批。
- 未经明确要求不要推送、发布、创建定时任务或改变权限。
- 合并前必须以当前 head 的相关检查、工作树和 diff 审查为准。
- 不能复用旧提交的绿灯，也不能把 Pages 部署当作正式验收。
- 优先阅读 [`README.md`](README.md)、[`docs/development-validation.md`](docs/development-validation.md) 和 [`docs/implemented-features.md`](docs/implemented-features.md)。
- 设计记录和归档中的历史成绩只作背景，当前行为以源码、测试和本文件为准。
- 其他文档入口包括 [`docs/architecture-roadmap.md`](docs/architecture-roadmap.md)、[`docs/plugin-development.md`](docs/plugin-development.md)、[`docs/ui-design.md`](docs/ui-design.md)、[`docs/desktop-interaction.md`](docs/desktop-interaction.md) 和 [`docs/workspace-transaction-design.md`](docs/workspace-transaction-design.md)。
