import { defaultShortcuts } from './defaults'
import type { Shortcut } from '../types'

/** Repair only known obsolete defaults; retain custom URLs, titles and icons. */
export function migrateLegacyShortcuts(shortcuts: Shortcut[]): Shortcut[] {
  const defaultShortcutById = new Map(defaultShortcuts.map((shortcut) => [shortcut.id, shortcut]))
  const outdatedDefaultIcons: Record<string, string> = {
    lunwenmao: 'ebd5cc9193de437e76de2ca1abd2121.png',
    fox: '24f02a8178e623d22dc563857bf32f8.png',
    infinitytab: 'bc545d7b32d3c84c3041ca092fb2689.png',
  }
  const outdatedDefaultUrls: Record<string, string> = {
    fox: 'https://www.google.com/',
    games: 'https://inftab.com/',
    infinitytab: 'https://inftab.com/',
  }
  let changed = false
  const migrated = shortcuts.map((shortcut) => {
    const defaults = defaultShortcutById.get(shortcut.id)
    if (!defaults) return shortcut
    const outdatedIcon = outdatedDefaultIcons[shortcut.id]
    const outdatedUrl = outdatedDefaultUrls[shortcut.id]
    const icon = shortcut.icon === outdatedIcon ? defaults.icon : shortcut.icon ?? defaults.icon
    const url = shortcut.url === outdatedUrl ? defaults.url ?? shortcut.url : shortcut.url
    const migratedShortcut: Shortcut = { ...defaults, ...shortcut, icon, url }
    const keys = Object.keys(migratedShortcut)
    if (keys.length === Object.keys(shortcut).length
      && keys.every((key) => migratedShortcut[key as keyof Shortcut] === shortcut[key as keyof Shortcut])) return shortcut
    changed = true
    return migratedShortcut
  })
  return changed ? migrated : shortcuts
}
