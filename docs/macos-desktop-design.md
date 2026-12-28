# 统一 macOS 外壳设计

[MacShell.vue](../src/shell/MacShell.vue) 在整个标签页生命周期中管理一个桌面。桌面、Launchpad 和极简视图共享壁纸、图标、工作区与会话。Finder 和应用窗口留在桌面层，打开 Launchpad 时隐藏并停用该层，返回后继续使用原来的窗口和草稿。

## 构图与响应式策略

| 区域 | 常规桌面 | 紧凑布局 |
| --- | --- | --- |
| 菜单栏 | 应用、文件、显示、窗口与状态区 | Inftab 和「更多」，工作区名称截断，时间省略日期 |
| 图标 | 从右上向下填充，支持自由坐标和吸附 | 96px 单元逐行投影，纵向滚动，长按后可显式排布 |
| Dock | Finder 和 Launchpad 常驻，区分固定与运行项 | 两侧及底部预留安全区，横向滚动，上滑切换 Launchpad |
| Launchpad | 采用当前 Space 的网格和图标偏好 | 3～5 列，短屏最多两行，滑动翻页，过高内容可滚动 |
| Finder、工具与系统设置 | 可移动、缩放、停靠和最小化 | 前台窗口填满菜单栏与 Dock 之间的区域，保留关闭和最小化 |
| Mission Control | 顶部 Space 缩略图和窗口预览 | 横向 Space 卡片与纵向窗口列表，点击更多操作可移动窗口 |
| 编辑器 | 居中的表单 | 底部 Sheet，内容区滚动，底部保留安全区 |
| 小组件 | 桌面侧边栏支持不同卡片宽度 | 单列垂直排列，宽横屏与图标并排，卡片区单独滚动 |

[useLauncherItems.ts](../src/composables/useLauncherItems.ts) 在宽度 ≤780px、高度 ≤480px 或 `pointer: coarse` 时启用紧凑布局。菜单栏、图标、Mission Control 和窗口共用该结果。宽度和输入能力改变时，现有偏好、Dock 固定项和编辑器草稿应保留。

桌面图标通过 [projectGrid](../src/desktop/layout.ts) 按可用宽度和入口顺序排放。紧凑屏幕上只有用户明确整理才更新入口顺序。恢复常规宽度后重新解析保存的桌面坐标。窗口保留之前的自由几何、最大化和停靠状态，紧凑呈现期间暂停移动和缩放。

## 待执行的截图与交互矩阵

下表是本轮沙箱外验收清单。每组分别检查浅色和深色，并对自定义主题、减少动态效果和 200% 缩放抽查一次。

| CSS 视口 | 重点检查 |
| --- | --- |
| 1440×900 | 右列、菜单栏、系统 Dock、窗口并排和停靠。进入 Launchpad 再返回，Finder 查询和笔记草稿仍在 |
| 390×844 | 最多四列，长按图标整理、滚动小组件、Dock 滑动和编辑器键盘输入互不抢手势 |
| 320×568 | 默认三列，长 Space 名、时间、控制中心不挤出屏幕。展开图标外观后保存与关闭可达 |
| 844×390 | 五列上限和两行上限。验证两侧安全区、横向 Finder 操作栏、Space 卡片和窗口切换 |

建议另测 768×1024 和宽屏粗指针。准备 24 个固定入口、多个 Space、多个最小化窗口和超长名称，分别验证点击、触摸和键盘焦点。记录浏览器、输入方式、视口与失败步骤。浏览器模拟无法覆盖全部真机键盘和安全区行为。

## 历史参考

下列图片来自 2026 年 11 月的桌面设计批次，不能用于确认本轮已验收。

- [桌面（1440×900）](screenshots/macos-desktop/desktop.jpg)
- [Finder 列表](screenshots/macos-desktop/finder.jpg)
- [Finder 深色（1280×900）](screenshots/macos-desktop/finder-dark.jpg)
- [Spotlight](screenshots/macos-desktop/spotlight.jpg)
- [窗口概览](screenshots/macos-desktop/overview.jpg)

当前操作、取消和恢复规则见[桌面交互](desktop-interaction.md)，资源边界见[性能基线](performance-baseline.md)。
