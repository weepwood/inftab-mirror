# Inftab 界面规范

本地森林壁纸与「雾林 · 轻透」配色延续到统一 macOS 外壳。桌面、Launchpad、窗口和极简视图共用一套主题与工作区，窄屏只改变呈现和输入方式。

## 视觉层次

| 层级 | 内容和约束 |
| --- | --- |
| 壁纸 | 保留用户背景和遮罩。桌面标签用白字和阴影，选中时增加底色 |
| 桌面 | 新图标从右上向下排，遇到已保存位置避让。小组件和可选网页搜索占用自己的区域 |
| 应用 | Finder、系统设置和工具共用标题栏。活动窗口与后台窗口用投影、标题和控制按钮区分 |
| 系统入口 | 菜单栏和 Dock 在桌面与 Launchpad 间保持可用，常驻时间可在控制中心关闭 |
| 临时视图 | Launchpad 模糊壁纸。Mission Control 展示工作区和全部窗口。Spotlight 和编辑器收拢键盘焦点 |

主题令牌位于 [tokens.css](../src/styles/tokens.css)。[main.css](../src/styles/main.css) 提供共享控件，[desktop.css](../src/styles/desktop.css) 处理应用和设置，[shell.css](../src/styles/shell.css) 处理外壳与紧凑布局。浅色、深色、跟随系统和自定义配色都需检查对比度、选中状态及键盘焦点。图标使用本地资源，桌面、Launchpad、Spotlight 与 Dock 共用内置应用标识。

## 导航和搜索

- 菜单栏提供 Inftab、文件、显示和窗口菜单。紧凑视口保留 Inftab、更多、当前 Space、Spotlight、控制中心与可选时间。
- Launchpad 上方的输入框筛选当前页组中的入口。分页保留相邻页和末页行高，只有当前页可交互。滚轮在可滚动的内容区优先纵向滚动，触摸横划翻页。
- Spotlight 支持命令和资料查找。Ctrl/⌘ + F 打开本地入口查找，可切换当前或全部工作区。组合输入期间不触发提交，方向键改变选中结果，焦点保留在输入框。没有匹配时可新建入口或文件夹。
- 系统设置的分区导航随窗口宽度从侧栏变为横向栏。主题选择在小窗口收为原生下拉框。全局打开方式和 Launchpad 网格位于「快捷入口」。

## 窄屏与触控

紧凑布局适用于宽度不超过 780px、高度不超过 480px 或主指针为粗指针的环境。Launchpad 在 480px 以内最多四列，更窄时降至三列，其他紧凑视口最多五列。高度不超过 480px 时最多两行。偏好保留在原始设置和工作区覆盖项中。

- 桌面按可用宽度逐行排列，超出高度的图标在桌面内滚动。长按菜单进入触屏排布，完成后退出。
- 小组件单列纵向排列，卡片区独立滚动。宽横屏将这列放到图标旁边。待办概览可快速添加、完成和撤销，工具窗口使用相同数据。
- Dock 避开底部和两侧安全区，横向滚动可到达最后一项。紧凑布局暂停悬停放大和自动隐藏。
- Finder 和工具接近全屏。工作区卡片横向滚动，窗口按列表展示，提供可点击的移动菜单。
- 快捷入口、布局和文件夹编辑器从底部展开。快捷入口表单先显示名称、网址和工作区，外观可按需展开。表单主体独立滚动，保存和关闭保留在可见区域。首次提交错误须定位到对应字段。
- 支持减少动态效果与强制色彩。测试应覆盖 200% 缩放、虚拟键盘、横屏、长名称和超量内容，详见[验收矩阵](macos-desktop-design.md)。

## 历史截图

以下图片记录统一外壳之前的视觉方案。当前外壳的截图验收另行执行。

- [桌面首页](screenshots/home-desktop.webp)
- [手机首页](screenshots/home-mobile.webp)
- [入口不足的末页](screenshots/home-last-page.webp)
- [浅色设置](screenshots/settings-desktop.webp)
- [深色设置](screenshots/settings-dark.webp)
- [浅色下拉菜单](screenshots/settings-dropdown.webp)
- [深色下拉菜单](screenshots/settings-dropdown-dark.webp)
- [独立打开方式](screenshots/settings-opening.webp)
- [跨工作区本地查找](screenshots/search-desktop.webp)
- [手机查找](screenshots/search-mobile.webp)
- [深色查找空状态](screenshots/search-empty-dark.webp)
- [首页待办快速操作](screenshots/todo-home.webp)
