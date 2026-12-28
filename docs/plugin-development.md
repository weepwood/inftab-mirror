# 内置面板与首页小组件开发

项目关闭了 Vue Options API。新组件使用 `<script setup>` 或 `setup()`。生产构建按文件名匹配 `src/components/` 下以 `Panel.vue`、`Editor.vue` 或 `Dialog.vue` 结尾的组件并关闭模板静态提升。新增常驻组件时请检查 `vite.config.ts` 中的 `lazyForms`。

当前插件注册表用于组织仓库内受信任的功能模块，不会加载远程 JavaScript。新增模块时保持按需加载，并让数据校验、备份和交互测试跟上功能实现。

面板 adapter 的最小状态/操作上下文、属性和事件参数类型集中在 `src/plugins/registry.ts` 的 `PanelContextById`、`PanelPropsById`、`PanelEventsById`；首页小组件对应定义在 `src/plugins/widgetRegistry.ts` 的 `HomeWidgetContextById`、`HomeWidgetPropsById`、`HomeWidgetEventsById`。每个注册项将 `context`、`props` 和事件适配器与组件元数据放在同一处，TypeScript 会按 ID 限制可访问的上下文并检查返回值。为新模块只暴露它实际需要的状态和操作。若更改组件契约，同步更新这些类型和 `src/plugins/registry.test.ts` 中的键名断言，并为实际组件交互保留端到端回归。`npm run check` 会执行插件测试的静态类型检查。

首页组件架使用的注册表会同时决定该组件的上下文、属性和可选的 `listeners` 事件适配器；`getHomeWidgetProps` 与 `getHomeWidgetListeners` 必须接收同一份 `HomeWidgetPluginRegistry`。测试替代注册项时也要遵守此规则，避免操作被错误路由至默认全局注册项。只读组件可省略 `listeners`，组件架会使用空对象。

## 新增工具面板

1. 在 `src/plugins/routes.ts` 的 `panelApps` 中登记稳定、唯一的 ID、入口短标题、标记、搜索别名和可选的窗口全名、图标及颜色。`availablePanelIds`、默认入口和同名面板路由由此生成。保持已有入口顺序及 `wallpaper`、`wallpapers` 的历史映射。
2. 在 `src/plugins/registry.ts` 的 `panelPlugins` 中新增同 ID 的定义，提供最小 `context` 适配器、来自 `panelApps` 的标题、说明、异步组件、属性适配器和事件适配器。通过文件内的 `lazyPanel(() => import('…'))` 注册面板，统一提供加载状态、失败提示和重试。不要把面板组件静态引入首页。
3. 在 `src/components/launcherIcons.ts` 补充图标，并在 `src/data/commands.ts` 的 `panels` 中指定 Spotlight 展示顺序。保留用户的 Dock 固定项、隐藏项与排序。
4. 只通过 `PanelPluginContext` 暴露面板需要的操作；避免让页面组件直接依赖 `App.vue` 内部状态。
5. 在 `src/plugins/registry.test.ts` 覆盖 ID、路由、元数据和事件适配器，并为模块自身的数据处理和完整用户流程添加测试。

## 新增首页小组件

1. 在 `src/plugins/ids.ts` 的 `availableHomeWidgetIds` 中加入稳定、唯一的 ID。
2. 在 `src/plugins/widgetRegistry.ts` 用同 ID 注册最小 `context` 适配器、标题、说明、可选的关联面板、异步组件和属性适配器；交互式组件还需声明 `HomeWidgetEventsById` 的事件签名与 `listeners` 适配器。通过文件内的 `lazyWidget(() => import('…'))` 注册组件；该包装器同样使用 `lazyPluginComponent`，为组件保留一致的加载和重试反馈。
3. 在 `src/components/` 新建小组件。若需要详情视图，在注册信息中填写关联面板，标题会打开它；独立小组件省略 `panel`，标题显示为非操作文本。首页排序和移除由组件架统一处理。
4. 调整 `src/data/sanitize.ts` 与 `src/data/backup.ts` 的兼容逻辑（若 ID 由清单自动接受则仍需验证备份行为），确认旧备份缺少此项时仍能正常导入。
5. 为小组件显示、打开面板、排序、移除、窄视口布局和备份往返添加覆盖。
6. 新增 ID 会自动获得标准宽度默认值；若要为组件指定其他默认宽度或新增宽度变体，需同步更新 `Preferences.homeWidgetSizes`、清理逻辑和测试，并覆盖桌面网格行数及移动端横向滚动布局。
7. 对随日期变化的组件，在标签页重新获得焦点、恢复可见或跨过本地午夜时刷新内容，并在卸载时清理计时器和事件监听器。

### 示例：待办概览的共享操作

`todo-summary` 使用同一份 `useLocalWorkspace` 状态与操作；组件只接收数据和发出意图，不直接读写 `localStorage`：

```ts
// HomeWidgetContextById['todo-summary']
// Pick<HomeWidgetContext, 'todos' | 'addTodo' | 'toggleTodo'>
// HomeWidgetPropsById['todo-summary'] = { items: TodoItem[] }
// HomeWidgetEventsById['todo-summary']
// { add: (title: string) => void; toggle: (id: string) => void }
context: (context) => ({
  todos: context.todos,
  addTodo: context.addTodo,
  toggleTodo: context.toggleTodo,
}),
props: (context) => ({ items: context.todos }),
listeners: (context) => ({ add: context.addTodo, toggle: context.toggleTodo }),
```

组件声明 `defineEmits<{ add: [title: string]; toggle: [id: string] }>()`；组件架通过 `v-on="getHomeWidgetListeners(id, context, plugins)"` 绑定。新增与完成操作复用面板已有校验、数量限制和跨标签页合并。最近完成 ID、草稿和操作提示只属于当前组件，不纳入备份；撤销前检查目标仍存在且已完成，避免其他标签页删除或重新打开后误操作。

组件封装在可重试的异步边界内，不依赖对内部实例方法的直接调用。需要跨边界交互时优先使用 props / emits；入口查找的 Enter 通过已渲染首条结果执行同一打开路径，模块仍在加载或无结果时安全留在本地。

## 状态与质量要求

- 可持久化数据应由 `useLocalWorkspace` 管理，并在 sanitizer 中限制类型、数量和字段大小。
- 若面板与首页小组件共享状态，将状态放在 `useLocalWorkspace`，通过各自注册表的属性和事件适配器传入；为时间敏感或跨标签页状态选定正确的同步策略，并一并覆盖备份往返。
- 导入数据要验证引用关系；新增数据项要检查替换、合并、删除和跨标签页同步行为。
- 同一存储键发生并发编辑时，不同对象字段、不同 ID 记录和列表成员会尝试合并；同一字段、同 ID 新增/删除冲突以收到的外部值为准，同时发生排序调整时以外部顺序为准。像专注计时器这类状态应按语义选择是否启用合并。
- 浏览器权限按功能首次使用时申请；无需权限的网页版本应继续可用。
- Chrome 扩展从“常用网站”导入需通过可选 `topSites` 权限；只在用户点击该来源按钮时请求，并过滤危险协议、凭据 URL 和重复地址。
- 常用网站首页组件只在启用组件后读取浏览器的前几项常用网站，并先由用户点击授权按钮申请可选 `topSites` 权限；实现必须监听权限撤销、清空已读取数据，网页版本保留清晰的不可用说明。
- 联网小组件应由用户在首页设置中主动启用，展示数据来源并处理超时/离线重试；扩展端使用精确的可选主机权限，在用户点击授权时申请，不能在安装时扩大必需权限。
- 只读的可选浏览器数据小组件可使用 `useOptionalBrowserResource` 统一权限检查、变化订阅、防竞态刷新、撤权清理和卸载清理；小组件本身不应自动弹出权限请求。
- 先运行 `npm test`、`npm run check` 和 `npm run build`；涉及网站端完整交互、存储或权限的改动还要运行 `npm run test:e2e`，涉及扩展清单、可选权限或新标签页入口的改动还要运行 `npm run test:e2e:extension`。
- 保持首屏性能预算和异步分包检查通过。完成一个可独立审查的变更后再提交 Git，方便回退。
