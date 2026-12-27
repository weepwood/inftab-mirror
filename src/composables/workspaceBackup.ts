import type { Ref } from 'vue'
import { normalizeBackupWorkspaceOwnership, validateBackupWorkspaceContainer, type WorkspaceBackup } from '../data/backup'
import { defaultPreferences } from '../data/defaults'
import { defaultHomeWorkspace, maxHomeWorkspaces, sanitizeActiveHomeWorkspaceId, sanitizeHomeWorkspaces, type HomeWorkspace } from '../data/homeWorkspaces'
import { sanitizeActiveNoteId, sanitizeCountdowns, sanitizeCustomSearchEngines, sanitizeFolders, sanitizeHabits, sanitizeLauncherOrder, sanitizeNotes, sanitizePreferences, sanitizeShortcuts, sanitizeTodos, sanitizeWeatherCity } from '../data/sanitize'
import { defaultFocusTimerState, sanitizeFocusTimerState } from '../data/focusTimerState'
import { maxHabits } from '../data/habits'
import { mergeById } from '../data/mergeById'

/** Backup snapshot and validated import orchestration. The public format remains v1. */
import type { BackupCells } from './workspaceSnapshot'
export function restoreWorkspaceBackup(state:BackupCells,backup:WorkspaceBackup,mode:'merge'|'replace',detached=false):string|undefined {
  const { preferences, shortcuts, folders, launcherOrder, homeWorkspaces, activeHomeWorkspaceId, todos, habits, countdowns, notes, customSearchEngines, focusTimer, activeNoteId, weatherCity, builtInLauncherIds } = state
    if (!detached) {
      const { builtInLauncherIds, ...live } = state
      const staged = Object.fromEntries(Object.entries(live).map(([key, cell]) => [key, { value: JSON.parse(JSON.stringify(cell.value)) }])) as typeof live
      try {
        const error = restoreWorkspaceBackup({ ...staged, builtInLauncherIds },backup,mode,true)
        if (error) return error
      } catch {
        return '导入失败：备份数据无效，未修改当前工作区。'
      }
      // Apply the fully computed result only after every section validates.
      // Order dependent references after their owning collections.
      for (const key of ['customSearchEngines', 'shortcuts', 'folders', 'launcherOrder', 'homeWorkspaces', 'activeHomeWorkspaceId', 'todos', 'habits', 'countdowns', 'notes', 'activeNoteId', 'weatherCity', 'focusTimer', 'preferences'] as const) {
        const cell = live[key] as Ref<unknown>
        if (JSON.stringify(cell.value) !== JSON.stringify(staged[key].value)) cell.value = staged[key].value
      }
      return undefined
    }
    try {
      validateBackupWorkspaceContainer(backup.homeWorkspaces)
    } catch (error) {
      return `${error instanceof Error ? error.message : '备份工作区无法安全恢复。'} 未导入任何数据。`
    }
    const importedShortcuts = sanitizeShortcuts(backup.shortcuts, { allowOverlongCanonical: false })
    if (importedShortcuts.length !== backup.shortcuts.length) {
      return '导入失败：备份中的快捷入口包含无效或超长网址，未导入任何数据。'
    }
    const importedFolders = sanitizeFolders(backup.folders, importedShortcuts)
    const importedTodos = sanitizeTodos(backup.todos)
    const importedHabits = sanitizeHabits(backup.habits ?? [])
    const importedCountdowns = sanitizeCountdowns(backup.countdowns)
    const importedNotes = sanitizeNotes(backup.notes)
    const importedCustomSearchEngines = sanitizeCustomSearchEngines(backup.customSearchEngines ?? [])
    const importedWorkspaceItemIds = new Set([
      ...builtInLauncherIds,
      ...importedShortcuts.map((item) => item.id),
      ...importedFolders.map((item) => item.id),
    ])
    let incomingWorkspaces: HomeWorkspace[]
    try {
      const fallbackWorkspaceItems = [
        ...backup.launcherOrder,
        ...importedShortcuts.map((item) => item.id),
        ...importedFolders.map((item) => item.id),
      ]
      incomingWorkspaces = normalizeBackupWorkspaceOwnership(
        sanitizeHomeWorkspaces(
          backup.homeWorkspaces ?? [defaultHomeWorkspace(fallbackWorkspaceItems)],
          fallbackWorkspaceItems,
          builtInLauncherIds,
          importedWorkspaceItemIds,
          { preserveExplicitOwnership: true },
        ),
        importedShortcuts,
        importedFolders,
        builtInLauncherIds,
      )
    } catch (error) {
      return `${error instanceof Error ? error.message : '备份入口归属无法安全恢复。'} 未导入任何数据。`
    }
    if (mode === 'replace') {
      customSearchEngines.value = importedCustomSearchEngines
      shortcuts.value = importedShortcuts
      folders.value = importedFolders
      launcherOrder.value = sanitizeLauncherOrder(backup.launcherOrder, importedShortcuts, importedFolders)
      todos.value = importedTodos
      habits.value = importedHabits
      countdowns.value = importedCountdowns
      notes.value = importedNotes
      activeNoteId.value = sanitizeActiveNoteId(backup.activeNoteId, importedNotes)
      weatherCity.value = sanitizeWeatherCity(backup.weatherCity)
      focusTimer.value = backup.focusTimer ? sanitizeFocusTimerState(backup.focusTimer) : structuredClone(defaultFocusTimerState)
      preferences.value = sanitizePreferences(backup.preferences)
      homeWorkspaces.value = incomingWorkspaces
      activeHomeWorkspaceId.value = sanitizeActiveHomeWorkspaceId(backup.activeHomeWorkspaceId, homeWorkspaces.value)
      if (preferences.value.engine.startsWith('custom:')
        && !customSearchEngines.value.some((engine) => 'custom:' + engine.id === preferences.value.engine)) {
        preferences.value = sanitizePreferences({ ...preferences.value, engine: defaultPreferences.engine })
      }
      return undefined
    }
    const existingFolderIds = new Set(folders.value.map((folder) => folder.id))
    const existingShortcutIds = new Set(shortcuts.value.map((shortcut) => shortcut.id))
    const hasCrossTypeIdConflict = importedShortcuts.some((shortcut) => existingFolderIds.has(shortcut.id))
      || importedFolders.some((folder) => existingShortcutIds.has(folder.id))
    if (hasCrossTypeIdConflict) {
      return '合并失败：导入内容与现有文件夹或快捷入口使用了相同的入口 ID，未导入任何数据。请修改备份中的冲突 ID 后重试。'
    }
    const mergeLimits = [
      { label: '快捷入口', current: shortcuts.value, incoming: importedShortcuts, limit: 500 },
      { label: '文件夹', current: folders.value, incoming: importedFolders, limit: 500 },
      { label: '待办事项', current: todos.value, incoming: importedTodos, limit: 500 },
      { label: '习惯', current: habits.value, incoming: importedHabits, limit: maxHabits },
      { label: '纪念日', current: countdowns.value, incoming: importedCountdowns, limit: 500 },
      { label: '笔记', current: notes.value, incoming: importedNotes, limit: 500 },
      { label: '自定义搜索引擎', current: customSearchEngines.value, incoming: importedCustomSearchEngines, limit: 20 },
    ]
    const overLimitSections = mergeLimits.flatMap(({ label, current, incoming, limit }) => {
      const currentIds = new Set(current.map((item) => item.id))
      const newIds = new Set(incoming.map((item) => item.id).filter((id) => !currentIds.has(id)))
      return current.length + newIds.size > limit ? [label] : []
    })
    if (overLimitSections.length) {
      return `合并失败：${overLimitSections.join('、')}将超过数量上限，未导入任何数据。请先整理现有内容，或选择覆盖导入。`
    }
    const existingById = new Map(shortcuts.value.map(item => [item.id, item]))
    const mergedShortcutItems = sanitizeShortcuts(mergeById(shortcuts.value, importedShortcuts.map(item => item.tags === undefined && existingById.get(item.id)?.tags !== undefined ? { ...item, tags: existingById.get(item.id)!.tags } : item)))
    const mergedFolderItems = sanitizeFolders(mergeById(folders.value, importedFolders), mergedShortcutItems)
    const existingWorkspaceOwner = (itemId: string) => homeWorkspaces.value.find((workspace) => workspace.itemIds.includes(itemId))?.id
    const incomingWorkspaceOwner = (itemId: string) => incomingWorkspaces.find((workspace) => workspace.itemIds.includes(itemId))?.id
    const importedItemIds = new Set([...importedShortcuts.map((item) => item.id), ...importedFolders.map((item) => item.id)])
    for (const itemId of importedItemIds) {
      const currentOwner = existingWorkspaceOwner(itemId)
      const incomingOwner = incomingWorkspaceOwner(itemId)
      if (currentOwner && incomingOwner && currentOwner !== incomingOwner) {
        return `合并失败：入口“${itemId}”在不同工作区之间发生归属冲突，无法安全判断，未导入任何数据。`
      }
    }
    const mergedWorkspaceIds = new Set([
      ...homeWorkspaces.value.map((workspace) => workspace.id),
      ...incomingWorkspaces.map((workspace) => workspace.id),
    ])
    if (mergedWorkspaceIds.size > maxHomeWorkspaces) {
      return `合并失败：主页工作区将超过数量上限（最多 ${maxHomeWorkspaces} 组），未导入任何数据。`
    }
    const incomingWorkspaceById = new Map(incomingWorkspaces.map((workspace) => [workspace.id, workspace]))
    const existingWorkspaceIds = new Set(homeWorkspaces.value.map((workspace) => workspace.id))
    const mergedWorkspaces = homeWorkspaces.value.map((existing) => {
      const incoming = incomingWorkspaceById.get(existing.id)
      return incoming
        ? { ...incoming, ...(incoming.layout === undefined && existing.layout ? { layout: existing.layout } : {}), ...(incoming.desktop === undefined && existing.desktop ? { desktop: existing.desktop } : {}), itemIds: [...new Set([...existing.itemIds, ...incoming.itemIds])] }
        : existing
    })
    for (const incoming of incomingWorkspaces) {
      if (!existingWorkspaceIds.has(incoming.id)) mergedWorkspaces.push(incoming)
    }
    const importedActiveWorkspaceId = incomingWorkspaceById.has(backup.activeHomeWorkspaceId ?? '')
      ? backup.activeHomeWorkspaceId
      : activeHomeWorkspaceId.value
    let normalizedMergedWorkspaces: HomeWorkspace[]
    try {
      normalizedMergedWorkspaces = normalizeBackupWorkspaceOwnership(
        sanitizeHomeWorkspaces(mergedWorkspaces, launcherOrder.value, builtInLauncherIds, new Set([
          ...builtInLauncherIds,
          ...mergedShortcutItems.map((item) => item.id),
          ...mergedFolderItems.map((item) => item.id),
        ]), { preserveExplicitOwnership: true }),
        mergedShortcutItems,
        mergedFolderItems,
        builtInLauncherIds,
      )
    } catch (error) {
      return `${error instanceof Error ? error.message : '合并后的入口归属无法安全恢复。'} 未导入任何数据。`
    }
    customSearchEngines.value = sanitizeCustomSearchEngines(mergeById(customSearchEngines.value, importedCustomSearchEngines))
    shortcuts.value = mergedShortcutItems
    folders.value = mergedFolderItems
    homeWorkspaces.value = normalizedMergedWorkspaces
    activeHomeWorkspaceId.value = sanitizeActiveHomeWorkspaceId(importedActiveWorkspaceId, homeWorkspaces.value)
    launcherOrder.value = sanitizeLauncherOrder([...launcherOrder.value, ...backup.launcherOrder], shortcuts.value, folders.value)
    todos.value = sanitizeTodos(mergeById(todos.value, importedTodos))
    habits.value = sanitizeHabits(mergeById(habits.value, importedHabits))
    countdowns.value = sanitizeCountdowns(mergeById(countdowns.value, importedCountdowns))
    notes.value = sanitizeNotes(mergeById(notes.value, importedNotes))
    preferences.value = sanitizePreferences({ ...preferences.value, ...backup.preferences })
    if (preferences.value.engine.startsWith('custom:')
      && !customSearchEngines.value.some((engine) => 'custom:' + engine.id === preferences.value.engine)) {
      preferences.value = sanitizePreferences({ ...preferences.value, engine: defaultPreferences.engine })
    }
    const preferredNoteId = backup.notes.some((note) => note.id === backup.activeNoteId) ? backup.activeNoteId : activeNoteId.value
    activeNoteId.value = sanitizeActiveNoteId(preferredNoteId, notes.value)
    weatherCity.value = sanitizeWeatherCity(backup.weatherCity || weatherCity.value)
    if (backup.focusTimer) focusTimer.value = sanitizeFocusTimerState(backup.focusTimer)
    return undefined
}
