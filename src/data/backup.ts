import { sanitizeCustomTheme } from './customTheme'
import { validThemePresets } from './themeEditorData'
import { isRecord } from './validation'
import { availableHomeWidgetIds, maxDockItems, type CountdownItem, type CustomSearchEngine, type Habit, type Note, type Preferences, type Shortcut, type ShortcutFolder, type TodoItem } from '../types'
import { launcherItems } from './defaults'
import { sanitizeActiveNoteId, sanitizeCountdowns, sanitizeCustomSearchEngines, sanitizeFolders, sanitizeHabits, sanitizeLauncherOrder, sanitizeNotes, sanitizePreferences, sanitizeShortcuts, sanitizeTodos, sanitizeWeatherCity } from './sanitize'
import { maxWallpaperDataUrlLength } from './imageLimits'
import { sanitizeFocusTimerState, type FocusTimerState } from './focusTimerState'
import { defaultHomeWorkspace, defaultHomeWorkspaceId, maxHomeWorkspaces, sanitizeActiveHomeWorkspaceId, sanitizeHomeWorkspaces, type HomeWorkspace } from './homeWorkspaces'

export interface WorkspaceBackup {
  format: 'inftab-workspace'
  version: 1
  exportedAt: string
  preferences: Preferences
  shortcuts: Shortcut[]
  folders: ShortcutFolder[]
  launcherOrder: string[]
  todos: TodoItem[]
  habits?: Habit[]
  countdowns: CountdownItem[]
  notes: Note[]
  activeNoteId: string
  weatherCity: string
  customSearchEngines?: CustomSearchEngine[]
  focusTimer?: FocusTimerState
  homeWorkspaces?: HomeWorkspace[]
  activeHomeWorkspaceId?: string
}

// Parsing fills omitted optional preferences from defaults. Keep their source
// presence separately so selective migration can distinguish omission from an
// explicit false without changing the v1 backup shape.
const preferencePresence = new WeakMap<WorkspaceBackup, ReadonlySet<keyof Preferences>>()

export function hasBackupPreference(backup: WorkspaceBackup, key: keyof Preferences): boolean {
  const keys = preferencePresence.get(backup)
  return keys ? keys.has(key) : Object.hasOwn(backup.preferences, key) && backup.preferences[key] !== undefined
}

const maxItems = 500
const maxLauncherOrderItems = maxItems * 2 + launcherItems.length

/** A default workspace is required before the 20-workspace cap can be applied. */
export function validateBackupWorkspaceCapacity(value: unknown): void {
  if (!Array.isArray(value)) return
  const hasDefault = value.some((workspace) => isRecord(workspace) && workspace.id === defaultHomeWorkspaceId)
  if (value.length === maxHomeWorkspaces && !hasDefault) {
    throw new Error('备份显式提供了 20 个非默认工作区，但缺少默认工作区，无法无损导入。')
  }
}

export function validateBackupWorkspaceContainer(value: unknown): void {
  if (value === undefined) return
  validateArray(value, '主页工作区', maxHomeWorkspaces)
  const workspaceIds = new Set<string>()
  for (const workspace of value) {
    if (!isRecord(workspace) || typeof workspace.id !== 'string' || !workspace.id.length || workspace.id.length > 128 || !Array.isArray(workspace.itemIds)) {
      throw new Error('备份中的工作区结构无效，无法安全恢复入口归属。')
    }
    if (workspaceIds.has(workspace.id)) throw new Error('备份中包含重复的工作区 ID。')
    workspaceIds.add(workspace.id)
  }
  validateBackupWorkspaceCapacity(value)
}

/**
 * Resolve launcher ownership after sanitizing the backup collections. A folder
 * owns its members, and a nested folder tree must have one workspace owner.
 */
export function normalizeBackupWorkspaceOwnership(
  workspaces: HomeWorkspace[],
  shortcuts: Shortcut[],
  folders: ShortcutFolder[],
  builtInLauncherIds: readonly string[],
): HomeWorkspace[] {
  const defaultWorkspace = workspaces.find((workspace) => workspace.id === defaultHomeWorkspaceId)
  if (!defaultWorkspace) throw new Error('备份缺少默认工作区，无法安全恢复入口归属。')

  const owners = new Map<string, string>()
  for (const workspace of workspaces) {
    for (const itemId of workspace.itemIds) {
      if (!owners.has(itemId)) owners.set(itemId, workspace.id)
    }
  }

  const folderById = new Map(folders.map((folder) => [folder.id, folder]))
  const directFolderOwners = new Map<string, string>()
  for (const folder of folders) {
    const owner = owners.get(folder.id)
    if (owner) directFolderOwners.set(folder.id, owner)
  }
  const folderOwners = new Map<string, string>()
  const visitedFolders = new Set<string>()
  for (const folder of folders) {
    if (visitedFolders.has(folder.id)) continue
    const component: string[] = []
    const pending = [folder.id]
    const componentIds = new Set<string>()
    while (pending.length) {
      const id = pending.pop()!
      if (componentIds.has(id) || !folderById.has(id)) continue
      componentIds.add(id)
      component.push(id)
      const parentId = folderById.get(id)?.parentId
      if (parentId && folderById.has(parentId)) pending.push(parentId)
      for (const child of folders) if (child.parentId === id) pending.push(child.id)
    }
    component.forEach((id) => visitedFolders.add(id))
    const componentOwners = [...new Set(component.flatMap((id) => {
      const owner = directFolderOwners.get(id)
      return owner ? [owner] : []
    }))]
    if (componentOwners.length > 1) {
      throw new Error('备份中的嵌套文件夹引用了不同工作区，无法安全恢复入口归属。')
    }
    const owner = componentOwners[0] ?? defaultHomeWorkspaceId
    component.forEach((id) => folderOwners.set(id, owner))
  }

  const itemOwners = new Map<string, string>()
  for (const shortcut of shortcuts) itemOwners.set(shortcut.id, owners.get(shortcut.id) ?? defaultHomeWorkspaceId)
  for (const folder of folders) itemOwners.set(folder.id, folderOwners.get(folder.id) ?? defaultHomeWorkspaceId)
  for (const folder of folders) {
    const owner = folderOwners.get(folder.id) ?? defaultHomeWorkspaceId
    for (const shortcutId of folder.shortcutIds) {
      if (itemOwners.has(shortcutId)) itemOwners.set(shortcutId, owner)
    }
  }

  const itemIdsByWorkspace = new Map(workspaces.map((workspace) => [workspace.id, [] as string[]]))
  const append = (workspaceId: string, itemId: string) => {
    const itemIds = itemIdsByWorkspace.get(workspaceId)
    if (itemIds && !itemIds.includes(itemId)) itemIds.push(itemId)
  }
  for (const workspace of workspaces) {
    for (const itemId of workspace.itemIds) {
      if (itemOwners.get(itemId) === workspace.id) append(workspace.id, itemId)
    }
  }
  for (const item of [...shortcuts, ...folders]) {
    append(itemOwners.get(item.id) ?? defaultHomeWorkspaceId, item.id)
  }
  for (const workspace of workspaces) {
    for (const id of builtInLauncherIds) append(workspace.id, id)
  }

  return workspaces.map((workspace) => {
    const itemIds = itemIdsByWorkspace.get(workspace.id) ?? []
    const allowedDesktopIds = new Set(itemIds)
    return {
      ...workspace,
      itemIds,
      ...(workspace.desktop ? {
        desktop: {
          ...workspace.desktop,
          positions: Object.fromEntries(Object.entries(workspace.desktop.positions).filter(([id]) => allowedDesktopIds.has(id))),
        },
      } : {}),
    }
  })
}

function validateArray(value: unknown, label: string, limit = maxItems): asserts value is unknown[] {
  if (!Array.isArray(value) || value.length > limit) {
    throw new Error(`备份中的${label}数量无效（最多 ${limit} 项）。`)
  }
}

function optionalArray(source: Record<string, unknown>, key: string, label: string, limit = maxItems): unknown[] {
  if (!Object.hasOwn(source, key)) return []
  validateArray(source[key], label, limit)
  return source[key]
}

export function parseWorkspaceBackup(value: unknown): WorkspaceBackup {
  if (!isRecord(value) || value.format !== 'inftab-workspace' || value.version !== 1) {
    throw new Error('这不是受支持的 Inftab 备份文件。')
  }
  if (!isRecord(value.preferences)) throw new Error('备份文件缺少有效的页面设置。')
  validateArray(value.shortcuts, '快捷入口')
  const rawFolders = optionalArray(value, 'folders', '文件夹')
  validateArray(value.launcherOrder, '入口排序', maxLauncherOrderItems)
  validateArray(value.todos, '待办事项')
  const rawHabits = optionalArray(value, 'habits', '习惯', 100)
  const rawCountdowns = optionalArray(value, 'countdowns', '纪念日')
  const rawCustomSearchEngines = optionalArray(value, 'customSearchEngines', '自定义搜索引擎')
  validateArray(value.notes, '笔记')
  const rawPreferences = value.preferences
  const requiredPreferenceTypes: Record<string, (item: unknown) => boolean> = {
    engine: (item) => typeof item === 'string',
    mode: (item) => typeof item === 'string',
    wallpaper: (item) => typeof item === 'string',
    customWallpaper: (item) => typeof item === 'string',
    shade: (item) => typeof item === 'number' && Number.isFinite(item),
    iconSize: (item) => typeof item === 'number' && Number.isFinite(item),
    columns: (item) => typeof item === 'number' && Number.isFinite(item),
    showNames: (item) => typeof item === 'boolean',
    iconRadius: (item) => typeof item === 'number' && Number.isFinite(item),
  }
  if (Object.entries(requiredPreferenceTypes).some(([key, valid]) => !valid(rawPreferences[key]))) {
    throw new Error('备份文件结构不完整或已损坏。')
  }
  if (typeof rawPreferences.customWallpaper === 'string' && rawPreferences.customWallpaper.length > maxWallpaperDataUrlLength) {
    throw new Error('备份中的自定义壁纸超过大小限制。')
  }
  const optionalPreferenceTypes: Record<string, (item: unknown) => boolean> = {
    themeMode: (item) => ['light', 'dark', 'system'].includes(String(item)),
    themePalette: (item) => typeof item === 'string' && ['forest', 'slate', 'indigo', 'sand'].includes(item),
    customTheme: (item) => item === null || !!sanitizeCustomTheme(item),
    themePresets: validThemePresets,
    wallpaperRotation: (item) => ['off', 'hourly', 'daily'].includes(String(item)),
    wallpaperRotationLastAt: (item) => typeof item === 'number' && Number.isFinite(item) && item >= 0,
    hiddenLauncherIds: (item) => Array.isArray(item) && item.every((id) => typeof id === 'string' && launcherItems.some((launcher) => launcher.id === id && launcher.action && launcher.id !== 'settings')),
    dockItemIds: (item) => Array.isArray(item) && item.length <= maxDockItems && item.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 128),
    dockMagnification: (item) => typeof item === 'boolean',
    dockAutoHide: (item) => typeof item === 'boolean',
    dockFollowLauncherSize: (item) => typeof item === 'boolean',
    dockIconSize: (item) => typeof item === 'number' && Number.isFinite(item),
    dockIconGap: (item) => typeof item === 'number' && Number.isFinite(item),
    homeWidgetIds: (item) => Array.isArray(item) && item.every((id) => typeof id === 'string' && availableHomeWidgetIds.includes(id as typeof availableHomeWidgetIds[number])),
    homeWidgetSizes: (item) => isRecord(item)
      && Object.entries(item).every(([id, size]) => availableHomeWidgetIds.includes(id as typeof availableHomeWidgetIds[number]) && (size === 'standard' || size === 'wide' || size === 'full')),
    visibleSearchModes: (item) => Array.isArray(item) && item.every((mode) => ['html', 'photos', 'news', 'videos', 'map'].includes(String(mode))),
    showSearchBar: (item) => typeof item === 'boolean',
    showClock: (item) => typeof item === 'boolean',
    openShortcutsInNewTab: (item) => typeof item === 'boolean',
    openSearchInNewTab: (item) => typeof item === 'boolean',
    openBookmarksInNewTab: (item) => typeof item === 'boolean',
    openHistoryInNewTab: (item) => typeof item === 'boolean',
    rows: (item) => typeof item === 'number' && Number.isFinite(item),
    gridGapX: (item) => typeof item === 'number' && Number.isFinite(item),
    gridGapY: (item) => typeof item === 'number' && Number.isFinite(item),
    searchWidth: (item) => typeof item === 'number' && Number.isFinite(item),
    searchHeight: (item) => typeof item === 'number' && Number.isFinite(item),
    gridTopGap: (item) => typeof item === 'number' && Number.isFinite(item),
    pageTransitionMs: (item) => typeof item === 'number' && Number.isFinite(item),
    pageTransitionEffect: (item) => ['slide', 'particles', 'trails'].includes(String(item)),
    hoverGlow: (item) => typeof item === 'number' && Number.isFinite(item),
  }
  if (Object.entries(optionalPreferenceTypes).some(([key, valid]) => rawPreferences[key] !== undefined && !valid(rawPreferences[key]))) {
    throw new Error('备份文件中的页面设置无法识别。')
  }
  if (!value.launcherOrder.every((id) => typeof id === 'string' && id.length <= 128)) {
    throw new Error('备份中的入口排序包含无效数据。')
  }
  const rawLauncherOrder = value.launcherOrder as string[]

  // Backup preview and restore share the strict new-input URL boundary. Local
  // storage reads use the compatibility default in sanitizeShortcuts instead.
  const shortcuts = sanitizeShortcuts(value.shortcuts, { allowOverlongCanonical: false })
  const shortcutIds = new Set(shortcuts.map((shortcut) => shortcut.id))
  if (rawFolders.some((folder) => isRecord(folder) && typeof folder.id === 'string' && shortcutIds.has(folder.id))) {
    throw new Error('备份中的快捷入口与文件夹使用了相同的入口 ID。')
  }
  const folders = sanitizeFolders(rawFolders, shortcuts)
  const todos = sanitizeTodos(value.todos)
  const habits = sanitizeHabits(rawHabits)
  const countdowns = sanitizeCountdowns(rawCountdowns)
  const customSearchEngines = sanitizeCustomSearchEngines(rawCustomSearchEngines)
  const notes = sanitizeNotes(value.notes)
  if (shortcuts.length !== value.shortcuts.length || folders.length !== rawFolders.length || todos.length !== value.todos.length || habits.length !== rawHabits.length || countdowns.length !== rawCountdowns.length || notes.length !== value.notes.length || customSearchEngines.length !== rawCustomSearchEngines.length) {
    throw new Error('备份中包含重复或无法识别的数据，请检查文件后重试。')
  }
  if (!['google', 'baidu', 'bing', 'duckduckgo', 'sogou', 'yahoo', '360'].includes(String(value.preferences.engine))) {
    const selectedCustomEngineId = typeof value.preferences.engine === 'string' && value.preferences.engine.startsWith('custom:')
      ? value.preferences.engine.slice('custom:'.length)
      : ''
    if (!customSearchEngines.some((engine) => engine.id === selectedCustomEngineId)) throw new Error('备份中的搜索引擎无法识别。')
  }
  if (!['html', 'photos', 'news', 'videos', 'map'].includes(String(value.preferences.mode))) {
    throw new Error('备份中的搜索类型无法识别。')
  }
  if (value.preferences.pageTransitionEffect !== undefined && !['slide', 'particles', 'trails'].includes(String(value.preferences.pageTransitionEffect))) {
    throw new Error('备份中的翻页效果无法识别。')
  }

  const validDockIds = new Set([
    ...launcherItems.filter((launcher) => launcher.action && launcher.id !== 'settings').map((launcher) => launcher.id),
    ...shortcuts.map((shortcut) => shortcut.id),
    ...folders.map((folder) => folder.id),
  ])
  if (Array.isArray(rawPreferences.dockItemIds) && rawPreferences.dockItemIds.some((id) => !validDockIds.has(String(id)))) {
    throw new Error('备份包含无法识别的 Dock 入口。')
  }
  const preferences = sanitizePreferences(rawPreferences)
  validateBackupWorkspaceContainer(value.homeWorkspaces)
  if (value.activeHomeWorkspaceId !== undefined && typeof value.activeHomeWorkspaceId !== 'string') {
    throw new Error('备份中的当前工作区无效。')
  }
  const allowedWorkspaceItemIds = new Set([
    ...launcherItems.map((launcher) => launcher.id),
    ...shortcuts.map((shortcut) => shortcut.id),
    ...folders.map((folder) => folder.id),
  ])
  const homeWorkspaces = sanitizeHomeWorkspaces(
    value.homeWorkspaces ?? [defaultHomeWorkspace([...rawLauncherOrder, ...shortcuts.map((shortcut) => shortcut.id), ...folders.map((folder) => folder.id)])],
    rawLauncherOrder,
    launcherItems.map((launcher) => launcher.id),
    allowedWorkspaceItemIds,
    { preserveExplicitOwnership: true },
  )
  const normalizedHomeWorkspaces = normalizeBackupWorkspaceOwnership(homeWorkspaces, shortcuts, folders, launcherItems.map((launcher) => launcher.id))

  const parsed: WorkspaceBackup = {
    format: 'inftab-workspace',
    version: 1,
    exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt.slice(0, 100) : '',
    preferences,
    shortcuts,
    folders,
    launcherOrder: sanitizeLauncherOrder(value.launcherOrder, shortcuts, folders),
    todos,
    habits,
    countdowns,
    notes,
    activeNoteId: sanitizeActiveNoteId(typeof value.activeNoteId === 'string' ? value.activeNoteId.slice(0, 128) : '', notes),
    weatherCity: sanitizeWeatherCity(value.weatherCity),
    customSearchEngines,
    ...(value.focusTimer === undefined ? {} : { focusTimer: sanitizeFocusTimerState(value.focusTimer) }),
    homeWorkspaces: normalizedHomeWorkspaces,
    activeHomeWorkspaceId: sanitizeActiveHomeWorkspaceId(value.activeHomeWorkspaceId, normalizedHomeWorkspaces),
  }
  preferencePresence.set(parsed, new Set(
    Object.keys(rawPreferences).filter((key) => rawPreferences[key] !== undefined) as (keyof Preferences)[],
  ))
  return parsed
}
