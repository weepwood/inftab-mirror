import { normalizeFolderTree } from './folderTree'
import { sanitizeCustomTheme, sanitizeThemePresets } from './customTheme'
import { isRecord, isValidRecordId } from './validation'
import { defaultLauncherOrder, defaultPreferences, launcherItems, wallpaperChoices } from './defaults'
import { maxWallpaperDataUrlLength } from './imageLimits'
import { isValidCalendarDate } from './countdown'
import { sanitizeHabits } from './habits'
import { isValidCustomSearchTemplate } from './search'
import { sanitizeShortcutTags } from './shortcutTags'
import { normalizeWebUrl, type NormalizeWebUrlOptions } from './urls'
import { truncateCodePoints, truncateCodeUnits } from './text'
import { availableHomeWidgetIds, maxDockItems, type CountdownItem, type CustomSearchEngine, type HomeWidgetId, type Note, type Preferences, type SearchMode, type Shortcut, type ShortcutFolder, type TodoItem } from '../types'

const engines = new Set(['google', 'baidu', 'bing', 'duckduckgo', 'sogou', 'yahoo', '360'])
const searchModes = new Set<SearchMode>(['html', 'photos', 'news', 'videos', 'map'])
const transitionEffects = new Set(['slide', 'particles', 'trails'])
const customEngineId = /^[\w-]{1,128}$/
const palette = /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i
const fallbackShortcutColor = '#3d82f6'
const fallbackFolderColor = '#4176e8'
const reservedLauncherIds = new Set(launcherItems.map((item) => item.id))
const gradientColor = '(?:#(?:[\\da-f]{3}|[\\da-f]{4}|[\\da-f]{6}|[\\da-f]{8})|[a-z]{1,32}|(?:rgb|hsl)a?\\([\\d.%\\s,/+-]+\\))'
const gradientStop = `${gradientColor}(?:\\s+\\d+(?:\\.\\d+)?%)?`
const gradientDirection = '(?:(?:\\d+(?:\\.\\d+)?deg|to (?:top|right|bottom|left)(?: (?:top|right|bottom|left))?)\\s*,\\s*)?'
const safeLinearGradient = new RegExp(`^linear-gradient\\(\\s*${gradientDirection}${gradientStop}(?:\\s*,\\s*${gradientStop})+\\s*\\)$`, 'i')

function boundedNumber(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}

function boundedText(value: unknown, fallback: string, maxLength: number) {
  return typeof value === 'string' ? truncateCodePoints(value.trim(), maxLength) : fallback
}

function sanitizePaletteColor(value: unknown, fallback: string) {
  return isValidLauncherColor(value) ? value : fallback
}

export function isValidLauncherColor(value: unknown): value is string {
  return typeof value === 'string' && palette.test(value)
}

export function sanitizePreferences(value: unknown): Preferences {
  const raw = isRecord(value) ? value : {}
  const merged = { ...defaultPreferences, ...raw }
  const booleanPreference = (key: { [K in keyof Preferences]-?: Preferences[K] extends boolean ? K : never }[keyof Preferences]) => typeof raw[key] === 'boolean' ? raw[key] : defaultPreferences[key]
  const integerPreference = (key: 'dockIconSize' | 'dockIconGap' | 'columns' | 'rows', min: number, max: number) => Math.round(boundedNumber(raw[key], defaultPreferences[key], min, max))
  const manageableLauncherIds = new Set(launcherItems.filter((item) => item.action && item.id !== 'settings').map((item) => item.id))
  const hiddenLauncherIds = Array.isArray(raw.hiddenLauncherIds)
    ? [...new Set(raw.hiddenLauncherIds.filter((item): item is string => typeof item === 'string' && manageableLauncherIds.has(item)))]
    : [...defaultPreferences.hiddenLauncherIds]
  const dockItemIds = Array.isArray(raw.dockItemIds)
    ? [...new Set(raw.dockItemIds.filter(isValidRecordId))].slice(0, maxDockItems)
    : [...defaultPreferences.dockItemIds]
  const homeWidgetIds = Array.isArray(raw.homeWidgetIds)
    ? [...new Set(raw.homeWidgetIds.filter((item): item is HomeWidgetId => typeof item === 'string' && availableHomeWidgetIds.includes(item as HomeWidgetId)))]
    : [...defaultPreferences.homeWidgetIds]
  const rawWidgetSizes = isRecord(raw.homeWidgetSizes) ? raw.homeWidgetSizes : {}
  const homeWidgetSizes = Object.fromEntries(availableHomeWidgetIds.map((id) => [
    id,
    rawWidgetSizes[id] === 'wide' || rawWidgetSizes[id] === 'full' ? rawWidgetSizes[id] : 'standard',
  ])) as Preferences['homeWidgetSizes']
  const visibleSearchModes = Array.isArray(raw.visibleSearchModes)
    ? [...new Set(raw.visibleSearchModes.filter((item): item is SearchMode => typeof item === 'string' && searchModes.has(item as SearchMode))) ]
    : [...defaultPreferences.visibleSearchModes]
  const requestedSearchMode = typeof merged.mode === 'string' && searchModes.has(merged.mode as SearchMode)
    ? merged.mode as SearchMode
    : defaultPreferences.mode
  const mode = visibleSearchModes.includes(requestedSearchMode)
    ? requestedSearchMode
    : visibleSearchModes[0] ?? defaultPreferences.mode
  const wallpaper = typeof raw.wallpaper === 'string' && wallpaperChoices.some((choice) => choice.value === raw.wallpaper)
    ? raw.wallpaper
    : defaultPreferences.wallpaper
  const customWallpaperInput = typeof raw.customWallpaper === 'string' && raw.customWallpaper.length <= maxWallpaperDataUrlLength
    ? raw.customWallpaper.trim()
    : ''
  const customWallpaperUrl = /^https?:\/\//i.test(customWallpaperInput)
    ? normalizeWebUrl(customWallpaperInput) ?? ''
    : ''
  const customWallpaperGradient = safeLinearGradient.test(customWallpaperInput)
    ? customWallpaperInput.replace(/^linear-gradient/i, 'linear-gradient')
    : ''
  const customWallpaperData = /^data:image\/(webp|png|jpeg);base64,[a-z\d+/]+={0,2}$/i.test(customWallpaperInput)
    ? customWallpaperInput
    : ''
  const customWallpaper = customWallpaperUrl || customWallpaperGradient || customWallpaperData

  return {
    themeMode: merged.themeMode === 'light' || merged.themeMode === 'dark' || merged.themeMode === 'system'
      ? merged.themeMode
      : defaultPreferences.themeMode,
    themePalette: merged.themePalette === 'slate' || merged.themePalette === 'indigo' || merged.themePalette === 'sand'
      ? merged.themePalette : defaultPreferences.themePalette,
    ...(raw.customTheme === undefined ? {} : { customTheme: sanitizeCustomTheme(raw.customTheme) ?? null }),
    ...(raw.themePresets === undefined ? {} : { themePresets: sanitizeThemePresets(raw.themePresets) }),
    openShortcutsInNewTab: booleanPreference('openShortcutsInNewTab'),
    openSearchInNewTab: booleanPreference('openSearchInNewTab'),
    openBookmarksInNewTab: booleanPreference('openBookmarksInNewTab'),
    openHistoryInNewTab: booleanPreference('openHistoryInNewTab'),
    hiddenLauncherIds,
    dockItemIds,
    dockMagnification: booleanPreference('dockMagnification'),
    dockAutoHide: booleanPreference('dockAutoHide'),
    dockFollowLauncherSize: booleanPreference('dockFollowLauncherSize'),
    dockIconSize: integerPreference('dockIconSize', 32, 60),
    dockIconGap: integerPreference('dockIconGap', 0, 16),
    homeWidgetIds,
    homeWidgetSizes,
    engine: typeof merged.engine === 'string' && (engines.has(merged.engine) || /^custom:[\w-]{1,128}$/.test(merged.engine))
      ? merged.engine as Preferences['engine']
      : defaultPreferences.engine,
    mode,
    visibleSearchModes,
    showSearchBar: booleanPreference('showSearchBar'),
    showClock: booleanPreference('showClock'),
    wallpaper,
    customWallpaper,
    wallpaperRotation: merged.wallpaperRotation === 'hourly' || merged.wallpaperRotation === 'daily'
      ? merged.wallpaperRotation
      : 'off',
    wallpaperRotationLastAt: Math.min(Date.now(), boundedNumber(raw.wallpaperRotationLastAt, defaultPreferences.wallpaperRotationLastAt, 0, Number.MAX_SAFE_INTEGER)),
    shade: boundedNumber(raw.shade, defaultPreferences.shade, 0, 0.65),
    iconSize: boundedNumber(raw.iconSize, defaultPreferences.iconSize, 32, 160),
    columns: integerPreference('columns', 2, 12),
    rows: integerPreference('rows', 1, 8),
    gridGapX: boundedNumber(raw.gridGapX, defaultPreferences.gridGapX, 0, 80),
    gridGapY: boundedNumber(raw.gridGapY, defaultPreferences.gridGapY, 0, 100),
    searchWidth: boundedNumber(raw.searchWidth, defaultPreferences.searchWidth, 280, 1000),
    searchHeight: boundedNumber(raw.searchHeight, defaultPreferences.searchHeight, 36, 100),
    gridTopGap: boundedNumber(raw.gridTopGap, defaultPreferences.gridTopGap, 0, 180),
    pageTransitionMs: boundedNumber(raw.pageTransitionMs, defaultPreferences.pageTransitionMs, 0, 2000),
    pageTransitionEffect: typeof merged.pageTransitionEffect === 'string' && transitionEffects.has(merged.pageTransitionEffect)
      ? merged.pageTransitionEffect as Preferences['pageTransitionEffect']
      : defaultPreferences.pageTransitionEffect,
    hoverGlow: boundedNumber(raw.hoverGlow, defaultPreferences.hoverGlow, 0, 100),
    showNames: booleanPreference('showNames'),
    iconRadius: boundedNumber(raw.iconRadius, defaultPreferences.iconRadius, 0, 100),
  }
}

export function sanitizeCustomSearchEngines(value: unknown): CustomSearchEngine[] {
  if (!Array.isArray(value)) return []
  const result = new Map<string, CustomSearchEngine>()
  for (const candidate of value.slice(0, 20)) {
    if (!isRecord(candidate) || typeof candidate.id !== 'string' || !customEngineId.test(candidate.id)
      || typeof candidate.name !== 'string' || typeof candidate.template !== 'string') continue
    const name = truncateCodePoints(candidate.name.trim(), 40)
    const template = candidate.template.trim()
    if (!name || !isValidCustomSearchTemplate(template) || result.has(candidate.id)) continue
    result.set(candidate.id, { id: candidate.id, name, template })
  }
  return [...result.values()]
}

function uniqueRecords<T extends { id: string }>(values: unknown, parse: (value: Record<string, unknown>) => T | undefined): T[] {
  if (!Array.isArray(values)) return []
  const result = new Map<string, T>()
  for (const value of values.slice(0, 500)) {
    if (!isRecord(value)) continue
    const item = parse(value)
    if (item && !result.has(item.id)) result.set(item.id, item)
  }
  return [...result.values()]
}

function sanitizeShortcutIcon(value: unknown): string | undefined {
  if (value === undefined || value === '') return undefined
  if (typeof value !== 'string' || value.length > 3_000_000 || value.startsWith('//')) return undefined
  if (/^https?:\/\//i.test(value)) return normalizeWebUrl(value, { allowOverlongCanonical: true })
  // Icons bundled with the archived project are often stored as a bare filename
  // (for example `cee009...png`), while uploaded icons may be data URLs.
  return /^(?:\/(?!\/)|[\w.-]+(?:\/[\w.-]+)*\/?$|data:image\/(png|jpeg|webp|gif);base64,)/i.test(value)
    ? value
    : undefined
}

export function sanitizeShortcuts(value: unknown, options: NormalizeWebUrlOptions = { allowOverlongCanonical: true }): Shortcut[] {
  return uniqueRecords(value, (item) => {
    const url = normalizeWebUrl(item.url, options)
    if (!isValidRecordId(item.id) || reservedLauncherIds.has(item.id) || typeof item.title !== 'string'
      || typeof item.mark !== 'string' || !url) return undefined
    const title = truncateCodePoints(item.title.trim(), 80)
    if (!title) return undefined
    return {
      id: item.id,
      title,
      url,
      color: sanitizePaletteColor(item.color, fallbackShortcutColor),
      mark: truncateCodePoints(item.mark.trim(), 12),
      icon: sanitizeShortcutIcon(item.icon),
      ...(Array.isArray(item.tags) ? { tags: sanitizeShortcutTags(item.tags) } : {}),
    }
  })
}

export function sanitizeFolders(
  value: unknown,
  shortcuts: Shortcut[],
  options: { preserveUnknownShortcuts?: boolean } = {},
): ShortcutFolder[] {
  const shortcutIds = new Set(shortcuts.map((shortcut) => shortcut.id))
  const seenFolderIds = new Set<string>()
  const claimedShortcutIds = new Set<string>()
  const result: ShortcutFolder[] = []
  if (!Array.isArray(value)) return result
  for (const candidate of value.slice(0, 500)) {
    if (!isRecord(candidate)) continue
    const item = candidate
    if (!isValidRecordId(item.id) || seenFolderIds.has(item.id) || reservedLauncherIds.has(item.id) || shortcutIds.has(item.id)
      || typeof item.title !== 'string' || !item.title.trim()
      || typeof item.mark !== 'string' || !Array.isArray(item.shortcutIds) || item.shortcutIds.length > 500
      || !item.shortcutIds.every((id) => typeof id === 'string' && id.length <= 128)) continue
    const members = item.shortcutIds.filter((id): id is string => (options.preserveUnknownShortcuts || shortcutIds.has(id)) && !claimedShortcutIds.has(id))
    seenFolderIds.add(item.id)
    members.forEach((id) => claimedShortcutIds.add(id))
    result.push({
      id: item.id,
      title: truncateCodePoints(item.title.trim(), 80),
      color: sanitizePaletteColor(item.color, fallbackFolderColor),
      mark: truncateCodePoints(item.mark.trim(), 12),
      shortcutIds: [...new Set(members)],
      ...(isValidRecordId(item.parentId) ? { parentId: item.parentId } : {}),
    })
  }
  return normalizeFolderTree(result)
}

export function sanitizeTodos(value: unknown): TodoItem[] {
  return uniqueRecords(value, (item) => {
    if (!isValidRecordId(item.id) || typeof item.title !== 'string' || typeof item.done !== 'boolean') return undefined
    const title = truncateCodePoints(item.title.trim(), 500)
    return title ? { id: item.id, title, done: item.done } : undefined
  })
}

export { sanitizeHabits }

export function sanitizeCountdowns(value: unknown): CountdownItem[] {
  return uniqueRecords(value, (item) => {
    if (!isValidRecordId(item.id) || typeof item.title !== 'string' || !isValidCalendarDate(item.date)
      || (item.recurrence !== 'once' && item.recurrence !== 'yearly')) return undefined
    const title = truncateCodePoints(item.title.trim(), 80)
    return title ? { id: item.id, title, date: item.date, recurrence: item.recurrence } : undefined
  })
}

export function sanitizeNotes(value: unknown): Note[] {
  return uniqueRecords(value, (item) => {
    if (!isValidRecordId(item.id) || typeof item.title !== 'string' || typeof item.body !== 'string'
      || typeof item.updatedAt !== 'number' || !Number.isFinite(item.updatedAt)) return undefined
    return { id: item.id, title: truncateCodePoints(item.title, 500), body: truncateCodeUnits(item.body, 500_000), updatedAt: Math.max(0, item.updatedAt) }
  })
}

export function sanitizeWeatherCity(value: unknown): string {
  const city = boundedText(value, '上海', 100)
  return city || '上海'
}

export function sanitizeActiveNoteId(value: unknown, notes: Note[]): string {
  return typeof value === 'string' && notes.some((note) => note.id === value) ? value : notes[0]?.id ?? ''
}

export function sanitizeLauncherOrder(
  value: unknown,
  shortcuts: Shortcut[],
  folders: ShortcutFolder[] = [],
  options: { preserveUnknownShortcuts?: boolean } = {},
): string[] {
  const containedShortcuts = new Set(folders.flatMap((folder) => folder.shortcutIds))
  const visibleShortcuts = shortcuts.filter((shortcut) => !containedShortcuts.has(shortcut.id))
  const allowed = new Set([...launcherItems.map((item) => item.id), ...visibleShortcuts.map((item) => item.id), ...folders.map((folder) => folder.id)])
  if (options.preserveUnknownShortcuts && Array.isArray(value)) {
    for (const id of value) if (isValidRecordId(id)) allowed.add(id)
  }
  const order = Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === 'string' && allowed.has(id))) ]
    : []
  for (const id of defaultLauncherOrder) if (allowed.has(id) && !order.includes(id)) order.push(id)
  for (const item of visibleShortcuts) if (!order.includes(item.id)) order.push(item.id)
  for (const folder of folders) if (!order.includes(folder.id)) order.push(folder.id)
  return order
}

export function sanitizeStoredValue<T>(value: unknown, fallback: T): T {
  if (Array.isArray(fallback)) return (Array.isArray(value) ? value : fallback) as T
  if (isRecord(fallback) && isRecord(value)) return { ...fallback, ...value } as T
  return value === undefined || value === null ? fallback : value as T
}
