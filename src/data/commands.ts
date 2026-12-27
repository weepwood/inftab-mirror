export const homeCommands = [
  { id: 'find', label: '查找快捷入口', detail: '搜索', keywords: 'find search' },
  { id: 'add', label: '新建快捷入口', detail: '入口', keywords: 'add shortcut' },
  { id: 'panel:settings', label: '系统设置', detail: '设置', keywords: 'settings preferences 打开设置' },
  { id: 'panel:todos', label: '待办事项', detail: '工具', keywords: 'todo tasks' },
  { id: 'panel:notes', label: '笔记', detail: '工具', keywords: 'notes' },
  { id: 'panel:habits', label: '习惯打卡', detail: '工具', keywords: 'habit' },
  { id: 'panel:focus-timer', label: '专注计时', detail: '工具', keywords: 'focus timer' },
  { id: 'panel:weather', label: '天气', detail: '工具', keywords: 'weather' },
  { id: 'panel:calendar', label: '日历', detail: '工具', keywords: 'calendar' },
  { id: 'panel:countdowns', label: '纪念日', detail: '工具', keywords: 'countdown' },
  { id: 'panel:calculator', label: '计算器', detail: '工具', keywords: 'calculator' },
  { id: 'panel:bookmarks', label: '书签', detail: '工具', keywords: 'bookmark 浏览器书签' },
  { id: 'panel:history', label: '浏览历史', detail: '工具', keywords: 'history 历史记录' },
  { id: 'light', label: '切换浅色主题', detail: '外观', keywords: 'light theme' },
  { id: 'dark', label: '切换深色主题', detail: '外观', keywords: 'dark theme' },
  { id: 'system', label: '主题跟随系统', detail: '外观', keywords: 'system theme' },
  { id: 'minimal', label: '切换极简模式', detail: '视图', keywords: 'minimal' },
  { id: 'layout', label: '编辑布局与小组件', detail: '视图', keywords: 'layout widgets customize' },
  { id: 'home', label: '回到首页', detail: '视图', keywords: 'home' },
  { id: 'web', label: '网页搜索', detail: '搜索', keywords: 'web search' },
  { id: 'desktop:folder', label: '新建文件夹', detail: '入口', keywords: 'folder' },
  { id: 'desktop:finder', label: '打开 Finder', detail: '桌面', keywords: 'finder files' },
  { id: 'desktop:overview', label: 'Mission Control', detail: '桌面', keywords: '窗口概览 windows' },
  { id: 'launchpad', label: '切换 Launchpad', detail: '桌面', keywords: '启动台 launcher' },
] as const

export function filterCommands(query: string) {
  const terms = query.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return homeCommands.filter(command => terms.every(term => (command.label + ' ' + command.detail + ' ' + command.keywords).toLocaleLowerCase().includes(term)))
}
