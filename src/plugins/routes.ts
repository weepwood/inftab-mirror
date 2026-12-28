import type { LauncherItem } from '../types'

// Keep launcher order and presentation independent of the lazy panel components.
function app(title: string, mark: string, keywords: string, options: { name?: string; icon?: string; color?: string } = {}) {
  const name = options.name ?? title
  return { title, mark, keywords: name + ' ' + keywords, name, icon: options.icon, color: options.color ?? '#fff' }
}

export const panelApps = {
  weather: app('天气', '☁', 'weather', { color: '#36b3ff', icon: 'weather-default.png' }),
  countdowns: app('纪念日', '🎉', 'countdown', { name: '纪念日与倒计时' }),
  habits: app('习惯打卡', '✓', 'habit'),
  todos: app('待办事项', '✓', 'todo tasks', { icon: '6e49210c084629259f22609980c48ecf.png' }),
  'focus-timer': app('专注计时', '⏱', 'focus timer'),
  notes: app('笔记', '▮', 'notes', { icon: '006b88c07a2e87d5a61f3c969a70575c.png' }),
  settings: app('设置', '⚙', 'settings preferences 打开设置', { name: '系统设置', icon: '9622b98e90dd4f107d23481566095b34.png' }),
  bookmarks: app('书签', '☆', 'bookmark 浏览器书签', { name: '浏览器书签' }),
  history: app('浏览历史', '↶', 'history 历史记录'),
  calculator: app('计算器', '＋', 'calculator'),
  calendar: app('日历', '日', 'calendar'),
}
export type PanelId = keyof typeof panelApps
export const availablePanelIds = Object.keys(panelApps) as PanelId[]
export const appName = (id?: PanelId) => id ? panelApps[id].name : 'Finder'

export const launcherPanelRoutes = {
  ...Object.fromEntries(availablePanelIds.map(id => [id, id])) as { [Id in PanelId]: Id },
  wallpaper: 'settings',
} as const
export type LauncherPanelAction = keyof typeof launcherPanelRoutes

export const shortcutPanelRoutes: Readonly<Record<string, PanelId>> = {
  wallpapers: 'settings',
}

export function launcherPanel(item: LauncherItem) {
  if (item.action) return launcherPanelRoutes[item.action]
  if (item.shortcut && Object.hasOwn(shortcutPanelRoutes, item.id)) return shortcutPanelRoutes[item.id]
}
