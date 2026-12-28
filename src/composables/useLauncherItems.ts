import { computed, type Ref } from 'vue'
import { launcherItems } from '../data/defaults'
import { resolveWorkspaceLayout } from '../data/workspaceLayout'
import type { LauncherItem, ShortcutFolder } from '../types'
import type { useLocalWorkspace } from './useLocalWorkspace'

type Workspace = ReturnType<typeof useLocalWorkspace>
type LauncherSource = Pick<Workspace,
  | 'preferences'
  | 'shortcuts'
  | 'folders'
  | 'launcherOrder'
  | 'homeWorkspaces'
  | 'activeHomeWorkspaceId'
  | 'todos'
>

export function useLauncherItems(
  { preferences, shortcuts, folders, launcherOrder, homeWorkspaces, activeHomeWorkspaceId, todos }: LauncherSource,
  viewport: Readonly<Ref<{ width: number; height: number; coarse?: boolean }>>,
) {
  const activeHomeWorkspace = computed(() => homeWorkspaces.value.find(workspace => workspace.id === activeHomeWorkspaceId.value) ?? homeWorkspaces.value[0]!)
  const activeHomeWorkspaceItemIds = computed(() => new Set(activeHomeWorkspace.value?.itemIds))
  const compact = computed(() => viewport.value.width <= 780 || viewport.value.height <= 480 || !!viewport.value.coarse)
  const layoutPreferences = computed(() => ({
    ...preferences.value,
    ...resolveWorkspaceLayout(preferences.value, activeHomeWorkspace.value?.layout),
  }))
  // The effective Space settings stay independent of the Launchpad projection.
  const launchpadPreferences = computed(() => {
    const p = layoutPreferences.value
    if (!compact.value) return p
    const { width, height } = viewport.value
    const limit = width <= 480 ? Math.min(4, Math.floor(width / 90)) : 5
    return { ...p, columns: Math.max(3, Math.min(p.columns, limit)), rows: height <= 480 ? Math.min(p.rows, 2) : p.rows }
  })
  const layoutColumns = computed(() => launchpadPreferences.value.columns)
  const pageSize = computed(() => layoutColumns.value * launchpadPreferences.value.rows)

  const iconBase = `${import.meta.env.BASE_URL}inftab-icons/`
  const builtinLauncherItems = launcherItems.map(item => ({ ...item, icon: item.icon ? iconBase + item.icon : undefined }))
  const shortcutLauncherItems = computed<LauncherItem[]>(() => shortcuts.value.map(shortcut => ({
    id: shortcut.id, title: shortcut.title, color: shortcut.color, mark: shortcut.mark,
    icon: shortcut.icon ? (/^(https?:|data:|\/)/i.test(shortcut.icon) ? shortcut.icon : iconBase + shortcut.icon) : undefined,
    shortcut,
  })))
  const folderLauncherItems = computed<LauncherItem[]>(() => folders.value.map(folder => ({
    id: folder.id, title: folder.title, color: folder.color, mark: folder.mark, folder,
  })))
  const orderedLauncherItems = computed<LauncherItem[]>(() => {
    const order = new Map(launcherOrder.value.map((id, index) => [id, index]))
    return [...builtinLauncherItems, ...shortcutLauncherItems.value, ...folderLauncherItems.value]
      .sort((left, right) => (order.get(left.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(right.id) ?? Number.MAX_SAFE_INTEGER))
  })
  const pendingTodoCount = computed(() => todos.value.filter(todo => !todo.done).length)
  const availableLauncherItems = computed(() => orderedLauncherItems.value.map(item => item.id === 'todos'
    ? { ...item, badge: pendingTodoCount.value || undefined } : item))
  const launcherById = computed(() => new Map(availableLauncherItems.value.map(item => [item.id, item])))
  const folderPreviewItems = computed(() => availableLauncherItems.value.filter(item => item.shortcut))

  const hiddenLauncherIds = computed(() => new Set(preferences.value.hiddenLauncherIds))
  const folderedShortcutIds = computed(() => new Set(folders.value.flatMap(folder => folder.shortcutIds)))
  const allLauncherItems = computed(() => availableLauncherItems.value.filter(item => activeHomeWorkspaceItemIds.value.has(item.id)
    && !hiddenLauncherIds.value.has(item.id)
    && (!item.shortcut || !folderedShortcutIds.value.has(item.id))))
  const pageCount = computed(() => Math.max(1, Math.ceil(allLauncherItems.value.length / pageSize.value)))

  // Pinned items follow workspace membership even when hidden or inside a folder.
  const homeDockItems = computed(() => preferences.value.dockItemIds.flatMap(id =>
    activeHomeWorkspaceItemIds.value.has(id) ? launcherById.value.get(id) ?? [] : [],
  ))

  function dockFolderItems(folder: ShortcutFolder) {
    if (!activeHomeWorkspaceItemIds.value.has(folder.id)) return []
    return [
      ...allLauncherItems.value.filter(item => item.folder?.parentId === folder.id),
      ...folder.shortcutIds.flatMap(id => {
        const item = launcherById.value.get(id)
        return item?.shortcut && activeHomeWorkspaceItemIds.value.has(id) && !hiddenLauncherIds.value.has(id) ? item : []
      }),
    ]
  }

  return {
    compact,
    activeHomeWorkspace,
    layoutPreferences,
    launchpadPreferences,
    layoutColumns,
    availableLauncherItems,
    launcherById,
    allLauncherItems,
    folderPreviewItems,
    homeDockItems,
    dockFolderItems,
    pageCount,
  }
}
