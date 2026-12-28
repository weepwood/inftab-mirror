import { panelApps, type PanelId } from '../plugins/routes'

// Spotlight's command order is independent of the default desktop order.
const panels: PanelId[] = ['settings', 'todos', 'notes', 'habits', 'focus-timer', 'weather', 'calendar', 'countdowns', 'calculator', 'bookmarks', 'history']

export const homeCommands = [
  { id: 'find', label: '查找快捷入口', detail: '搜索', keywords: 'find search' },
  { id: 'add', label: '新建快捷入口', detail: '入口', keywords: 'add shortcut' },
  ...panels.map(id => {
    const { title, name, keywords } = panelApps[id]
    return { id: 'panel:' + id, label: id === 'settings' ? name : title, detail: id === 'settings' ? title : '工具', keywords }
  }),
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
