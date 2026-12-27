import { h, type Component } from 'vue'
import type { LauncherAction, LauncherItem } from '../types'
import { Bookmark, CalendarDays, CalendarCheck, Calculator, CloudSun, History, Image, ListTodo, PartyPopper, Settings, StickyNote, Timer } from '@lucide/vue'

// Shared by the desktop, Launchpad, Dock and Spotlight so built-in tools keep a consistent identity.
export const launcherIcons: Record<string, Component> = {
  bookmarks: Bookmark,
  history: History,
  calendar: CalendarDays,
  calculator: Calculator,
  weather: CloudSun,
  countdowns: PartyPopper,
  habits: CalendarCheck,
  todos: ListTodo,
  'focus-timer': Timer,
  notes: StickyNote,
  settings: Settings,
  wallpaper: Image,
} satisfies Record<LauncherAction, Component>

export function BuiltinIcon({ item, size }: { item: LauncherItem; size: number }) {
  const icon = h(launcherIcons[item.action!]!, { size, strokeWidth: 1.8 })
  const count = item.badge
  return count ? [icon, h('span', { class: 'shortcut-badge', 'aria-hidden': true }, count > 99 ? '99+' : count)] : icon
}

export function launcherLabel({ title, badge }: LauncherItem) {
  return badge ? `${title}，${badge} 项未完成` : title
}
