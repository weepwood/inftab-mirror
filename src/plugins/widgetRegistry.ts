import type { Component } from 'vue'
import type { CountdownItem, Habit, Note, Preferences, TodoItem } from '../types'
import type { FocusTimerState } from '../data/focusTimer'
import type { PanelId } from './ids'
import type { HomeWidgetId } from './ids'
import { lazyPluginComponent } from './asyncComponent'

export interface HomeWidgetContext {
  preferences: Pick<Preferences, 'openBookmarksInNewTab' | 'openHistoryInNewTab' | 'openShortcutsInNewTab'>
  todos: TodoItem[]
  addTodo: (title: string) => void
  toggleTodo: (id: string) => void
  habits: Habit[]
  countdowns: CountdownItem[]
  notes: Note[]
  activeNoteId: string
  weatherCity: string
  focusTimer: FocusTimerState
}

type NoProps = Record<string, never>
type NoContext = Record<string, never>

export interface HomeWidgetContextById {
  'todo-summary': Pick<HomeWidgetContext, 'todos' | 'addTodo' | 'toggleTodo'>
  'habits-summary': Pick<HomeWidgetContext, 'habits'>
  'countdown-summary': Pick<HomeWidgetContext, 'countdowns'>
  'notes-summary': Pick<HomeWidgetContext, 'notes' | 'activeNoteId'>
  'calendar-summary': NoContext
  'weather-summary': Pick<HomeWidgetContext, 'weatherCity'>
  'focus-timer-summary': Pick<HomeWidgetContext, 'focusTimer'>
  'bookmarks-summary': { openInNewTab: boolean }
  'history-summary': { openInNewTab: boolean }
  'news-summary': NoContext
  'top-sites-summary': { openInNewTab: boolean }
  'clock-summary': NoContext
}

export interface HomeWidgetPropsById {
  'todo-summary': { items: TodoItem[] }
  'habits-summary': { items: Habit[] }
  'countdown-summary': { items: CountdownItem[] }
  'notes-summary': { notes: Note[]; activeId: string }
  'calendar-summary': NoProps
  'weather-summary': { city: string }
  'focus-timer-summary': { state: FocusTimerState }
  'bookmarks-summary': { openInNewTab: boolean }
  'history-summary': { openInNewTab: boolean }
  'news-summary': NoProps
  'top-sites-summary': { openInNewTab: boolean }
  'clock-summary': NoProps
}

export type HomeWidgetEventsById = {
  [Id in HomeWidgetId]: Id extends 'todo-summary'
    ? { add: (title: string) => void; toggle: (id: string) => void } : NoProps
}

export type HomeWidgetPlugin<Id extends HomeWidgetId = HomeWidgetId> = {
  context: (context: HomeWidgetContext) => HomeWidgetContextById[Id]
  title: string
  description: string
  panel?: PanelId
  component: Component
  props: (context: HomeWidgetContextById[Id]) => HomeWidgetPropsById[Id]
  listeners?: (context: HomeWidgetContextById[Id]) => Partial<HomeWidgetEventsById[Id]>
}

export type HomeWidgetPluginRegistry = { [Id in HomeWidgetId]: HomeWidgetPlugin<Id> }

function lazyWidget(loader: () => Promise<{ default: Component }>) {
  return lazyPluginComponent(loader, '正在加载小组件…', '小组件加载失败，请重试。')
}

export const homeWidgetPlugins = {
  'todo-summary': {
    context: (context) => ({ todos: context.todos, addTodo: context.addTodo, toggleTodo: context.toggleTodo }),
    title: '待办概览',
    description: '直接添加、完成和撤销完成待办',
    panel: 'todos',
    component: lazyWidget(() => import('../components/TodoSummaryWidget.vue')),
    props: (context) => ({ items: context.todos }),
    listeners: (context) => ({ add: context.addTodo, toggle: context.toggleTodo }),
  },
  'habits-summary': {
    context: (context) => ({ habits: context.habits }),
    title: '习惯打卡',
    description: '查看今天已完成的习惯',
    panel: 'habits',
    component: lazyWidget(() => import('../components/HabitsSummaryWidget.vue')),
    props: (context) => ({ items: context.habits }),
  },
  'countdown-summary': {
    context: (context) => ({ countdowns: context.countdowns }),
    title: '倒计时',
    description: '显示最近的纪念日或重要日期',
    panel: 'countdowns',
    component: lazyWidget(() => import('../components/CountdownSummaryWidget.vue')),
    props: (context) => ({ items: context.countdowns }),
  },
  'notes-summary': {
    context: (context) => ({ notes: context.notes, activeNoteId: context.activeNoteId }),
    title: '便签',
    description: '在首页预览最近编辑的笔记',
    panel: 'notes',
    component: lazyWidget(() => import('../components/NotesSummaryWidget.vue')),
    props: (context) => ({ notes: context.notes, activeId: context.activeNoteId }),
  },
  'calendar-summary': {
    context: () => ({}),
    title: '月历',
    description: '在首页查看本月日期和今天',
    panel: 'calendar',
    component: lazyWidget(() => import('../components/CalendarSummaryWidget.vue')),
    props: (_context) => ({}),
  },
  'weather-summary': {
    context: (context) => ({ weatherCity: context.weatherCity }),
    title: '天气',
    description: '在首页查看当前城市天气',
    panel: 'weather',
    component: lazyWidget(() => import('../components/WeatherSummaryWidget.vue')),
    props: (context) => ({ city: context.weatherCity }),
  },
  'focus-timer-summary': {
    context: (context) => ({ focusTimer: context.focusTimer }),
    title: '专注计时',
    description: '在首页查看专注或休息计时状态',
    panel: 'focus-timer',
    component: lazyWidget(() => import('../components/FocusTimerSummaryWidget.vue')),
    props: (context) => ({ state: context.focusTimer }),
  },
  'bookmarks-summary': {
    context: (context) => ({ openInNewTab: context.preferences.openBookmarksInNewTab }),
    title: '书签概览',
    description: '在首页快速打开浏览器书签中的前几项',
    panel: 'bookmarks',
    component: lazyWidget(() => import('../components/BookmarksSummaryWidget.vue')),
    props: (context) => ({ openInNewTab: context.openInNewTab }),
  },
  'history-summary': {
    context: (context) => ({ openInNewTab: context.preferences.openHistoryInNewTab }),
    title: '最近访问',
    description: '在首页快速打开最近访问的网页',
    panel: 'history',
    component: lazyWidget(() => import('../components/HistorySummaryWidget.vue')),
    props: (context) => ({ openInNewTab: context.openInNewTab }),
  },
  'news-summary': {
    context: () => ({}),
    title: '热门资讯',
    description: '查看 Hacker News 热门技术资讯；启用后按需联网',
    component: lazyWidget(() => import('../components/NewsSummaryWidget.vue')),
    props: (_context) => ({}),
  },
  'top-sites-summary': {
    context: (context) => ({ openInNewTab: context.preferences.openShortcutsInNewTab }),
    title: '常用网站',
    description: '按需读取浏览器提供的常用网站；仅在本机显示',
    component: lazyWidget(() => import('../components/TopSitesSummaryWidget.vue')),
    props: (context) => ({ openInNewTab: context.openInNewTab }),
  },
  'clock-summary': {
    context: () => ({}),
    title: '时钟',
    description: '数字时钟显示本地时间和日期，可与菜单栏时钟分开设置',
    component: lazyWidget(() => import('../components/ClockWidget.vue')),
    props: () => ({}),
  },
} satisfies HomeWidgetPluginRegistry

export function getHomeWidgetContextForPlugin<Id extends HomeWidgetId>(
  id: Id,
  context: HomeWidgetContext,
  plugins: HomeWidgetPluginRegistry = homeWidgetPlugins,
): HomeWidgetContextById[Id] {
  const plugin = plugins[id] as unknown as HomeWidgetPlugin<Id>
  return plugin.context(context)
}

export function getHomeWidgetProps<Id extends HomeWidgetId>(
  id: Id,
  context: HomeWidgetContext,
  plugins: HomeWidgetPluginRegistry = homeWidgetPlugins,
): HomeWidgetPropsById[Id] {
  const plugin = plugins[id] as HomeWidgetPlugin<Id>
  const pluginContext = getHomeWidgetContextForPlugin(id, context, plugins)
  return plugin.props(pluginContext)
}

export function getHomeWidgetListeners<Id extends HomeWidgetId>(
  id: Id,
  context: HomeWidgetContext,
  plugins: HomeWidgetPluginRegistry = homeWidgetPlugins,
): Partial<HomeWidgetEventsById[Id]> {
  const plugin = plugins[id] as HomeWidgetPlugin<Id>
  return plugin.listeners?.(getHomeWidgetContextForPlugin(id, context, plugins)) ?? {}
}
