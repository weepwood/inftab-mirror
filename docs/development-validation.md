# 开发与验证入口

本页集中记录当前的开发检查、工作流职责和根 `AGENTS.md` 的章节迁移。历史交接正文完整保留在 [`archive/agents-history-2026-11.md`](archive/agents-history-2026-11.md)。归档文件首行说明它是历史资料，原文中的根目录相对链接按原始位置保留，不作为当前导航。

## 根规范章节映射

| 旧 `AGENTS.md` 章节 | 当前位置 |
| --- | --- |
| `1. 项目定位与技术边界` | 根 `AGENTS.md` 的「项目定位与技术边界」 |
| `2. 接手顺序与当前交接快照` | 根 `AGENTS.md` 的「接手流程」；只保留可复用流程，不再维护滚动提交、PR 或 CI 状态 |
| `3. 代码导航与责任边界` | 根 `AGENTS.md` 的「模块导航」 |
| `4. 不可破坏的行为与数据契约` | 根 `AGENTS.md` 的「数据契约与保护边界」 |
| `5. 版本开发内容与后续路线` | 已完成版本能力见 `docs/implemented-features.md`，路线背景保留在 `docs/architecture-roadmap.md`，历史交接细节见归档 |
| `6. 开发验证、CI 与发布规范` | 本页「验证命令」与「工作流职责」，预算以 `scripts/check-bundle-size.mjs` 为准 |
| `7. Git 工作方式与 AI 协作` | 根 `AGENTS.md` 的「Git、提交与文档」 |
| `8. 继续阅读` | 根 `AGENTS.md` 的「Git、提交与文档」和本页文档入口 |
| `首页交互专项候选` 至旧文件末尾的所有日期化专项记录 | `docs/archive/agents-history-2026-11.md`，只作历史背景，不作为当前状态或验收证据 |

## 当前职责边界

- `dist/` 是 `npm run build` 产生的核心应用和 Manifest V3 扩展目录。
- `dist-web/` 是 `npm run build:web` 生成的 GitHub Pages 网站目录，额外包含受控 PWA 外壳。PWA 默认不启用，网站和扩展的存储及 Service Worker 边界相互独立。
- 统一外壳默认显示菜单栏时钟，默认隐藏常驻网页搜索。已有用户偏好、主题、工作区和备份字段不能因默认值变化而被重置。
- PWA、主题编辑和配置迁移已经在 main 的生产代码中。不要把旧候选 PR 或旧版本待办写成当前阻塞。

## 验证命令

统一外壳的分块、实测字节见[性能基线](performance-baseline.md)。触控、横屏和窗口恢复的待验收场景见[截图矩阵](macos-desktop-design.md)。生产懒加载测试使用构建后的分块名称，开发服务器上的模块名不能替代这些断言。

文档批不要求运行生产验证。代码变更按风险选择以下入口，命令应在当前 HEAD 的工作树运行。

```sh
npm run check
npm test
npm run build
npm run verify
npm run report:startup
npm run benchmark:launcher
```

专项浏览器入口包括以下组合。

```sh
npm run test:e2e -- e2e/data-management.spec.ts e2e/layout-editor.spec.ts e2e/storage-recovery.spec.ts e2e/workspace-journal.spec.ts e2e/desktop-storage.spec.ts
npm run test:e2e -- e2e/visual-system.spec.ts e2e/accessibility.spec.ts e2e/ui-refinements.spec.ts e2e/workspace-switcher.spec.ts e2e/desktop-alpha.spec.ts e2e/desktop-alpha2.spec.ts
npm run test:e2e:production -- e2e/pwa-offline.spec.ts e2e/pwa-update.spec.ts e2e/production-chunks.spec.ts
npm run test:e2e:extension
npm run test:e2e:stable
```

包体预算由构建门禁核验。当前口径是 首屏 JavaScript 60.5 KiB（61,952 B）、含首屏的全部 JavaScript 200 KiB（204,800 B）、CSS 64 KiB、总产物 4096 KiB。PWA 网站另有 bootstrap 512 B、网站新增 JavaScript 16 KiB 和完整网站 4 MiB 预算。报告应保留实际字节和余量，不用取整后的 KiB 替代门禁结果。

## 七个 GitHub Actions 工作流

| 工作流 | 触发与职责 |
| --- | --- |
| `CI` | PR 常规门禁，运行 `npm run verify`、核心包体/MV3 检查和 PWA 产物检查 |
| `Focused data validation` | 数据、备份、布局、恢复、工作区归属和桌面事务变更的 Chromium 专项 |
| `Focused UI validation` | 首页、浮层焦点、主题、无障碍和桌面交互专项，并运行入口基准 |
| `Focused PWA validation` | PWA 离线/更新、生产懒加载、扩展隔离和预算专项 |
| `Launcher sustained validation` | 网格、Dock 和导航的持续输入压力测试 |
| `Release validation` | 里程碑或手动触发的完整浏览器、生产构建和 MV3 验收 |
| `Deploy to GitHub Pages` | 将 `dist-web/` 发布到 Pages，不能代替正式 Release validation |

旧 CI 数字、候选 PR 状态和本机单次测量不在本页滚动维护。需要证据时，以当前提交新运行的检查、报告和产物为准。

## 文档链接检查

仓库内 Markdown 的相对链接应相对于所在文件解析。归档文件保留原始根目录上下文，链接检查时单独跳过 `docs/archive/`，不应为历史文件重写正文或破坏归档完整性。
