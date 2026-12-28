import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { defaultPreferences, launcherItems } from '../data/defaults'
import { defaultHomeWorkspace } from '../data/homeWorkspaces'
import type { LauncherItem, Shortcut } from '../types'
import { useLauncherItems } from './useLauncherItems'

function shortcut(id: string, icon?: string): Shortcut {
  return { id, title: id, url: 'https://example.test/', color: '#abc', mark: 'S', icon }
}

function setup() {
  const viewport = ref({ width: 1200, height: 800, coarse: false })
  const source: Parameters<typeof useLauncherItems>[0] = {
    preferences: ref({ ...defaultPreferences, hiddenLauncherIds: [], dockItemIds: [] }),
    shortcuts: ref([shortcut('site'), shortcut('member'), shortcut('other')]),
    folders: ref([{ id: 'folder', title: 'Group', color: '#123', mark: 'G', shortcutIds: ['member'] }]),
    launcherOrder: ref(['site', 'missing', 'todos', 'folder', 'weather']),
    homeWorkspaces: ref([
      defaultHomeWorkspace(['site', 'member', 'folder', 'weather', 'todos']),
      { id: 'work', name: 'Work', itemIds: ['weather', 'todos', 'other'] },
    ]),
    activeHomeWorkspaceId: ref('default'),
    todos: ref([]),
  }
  return { source, viewport, ...useLauncherItems(source, viewport) }
}

function ids(items: LauncherItem[]) {
  return items.map(item => item.id)
}

describe('useLauncherItems', () => {
  it('orders all kinds of entries, skips stale IDs and keeps unlisted entries in source order', () => {
    const { source, availableLauncherItems, launcherById, allLauncherItems } = setup()
    const unlisted = ids(launcherItems).filter(id => id !== 'todos' && id !== 'weather')
    expect(ids(availableLauncherItems.value)).toEqual(['site', 'todos', 'folder', 'weather', ...unlisted, 'member', 'other'])
    expect(launcherById.value.has('missing')).toBe(false)
    expect(launcherById.value.get('folder')?.folder).toBe(source.folders.value[0])
    expect(launcherById.value.get('site')?.shortcut).toBe(source.shortcuts.value[0])

    source.launcherOrder.value = ['weather', 'folder', 'site']
    expect(ids(allLauncherItems.value)).toEqual(['weather', 'folder', 'site', 'todos'])
  })

  it('prefixes bundled icons and preserves absolute, root-relative and inline shortcut icons', () => {
    const { source, launcherById } = setup()
    const base = `${import.meta.env.BASE_URL}inftab-icons/`
    expect(launcherById.value.get('weather')?.icon).toBe(base + 'weather-default.png')
    expect(launcherById.value.get('site')?.icon).toBeUndefined()
    source.shortcuts.value[0]!.icon = 'site.png'
    expect(launcherById.value.get('site')?.icon).toBe(base + 'site.png')
    for (const icon of ['https://example.test/a.png', '/icons/a.png', 'data:image/png;base64,AA==']) {
      source.shortcuts.value[0]!.icon = icon
      expect(launcherById.value.get('site')?.icon).toBe(icon)
    }
  })

  it('filters only the grid by visibility and folder membership, keeping global previews and lookup', () => {
    const { source, activeHomeWorkspace, allLauncherItems, folderPreviewItems, launcherById } = setup()
    source.preferences.value.hiddenLauncherIds = ['weather']
    expect(ids(allLauncherItems.value)).toEqual(['site', 'todos', 'folder'])
    expect(ids(folderPreviewItems.value)).toEqual(['site', 'member', 'other'])
    expect(launcherById.value.get('weather')?.action).toBe('weather')

    source.activeHomeWorkspaceId.value = 'work'
    expect(activeHomeWorkspace.value.id).toBe('work')
    expect(ids(allLauncherItems.value)).toEqual(['todos', 'other'])
    expect(ids(folderPreviewItems.value)).toEqual(['site', 'member', 'other'])

    source.activeHomeWorkspaceId.value = 'unknown'
    source.folders.value[0]!.shortcutIds = []
    expect(activeHomeWorkspace.value.id).toBe('default')
    expect(ids(allLauncherItems.value)).toEqual(['site', 'todos', 'folder', 'member'])
  })

  it('retains pinned order including hidden and foldered entries but drops missing and out-of-workspace IDs', () => {
    const { source, homeDockItems } = setup()
    source.preferences.value.hiddenLauncherIds = ['weather']
    source.preferences.value.dockItemIds = ['member', 'missing', 'other', 'weather', 'site']
    source.homeWorkspaces.value[0]!.itemIds.push('missing')
    expect(ids(homeDockItems.value)).toEqual(['member', 'weather', 'site'])
    source.activeHomeWorkspaceId.value = 'work'
    expect(ids(homeDockItems.value)).toEqual(['other', 'weather'])
  })

  it('lists only direct, visible Dock folder members in the active Space, preserving shortcut order', () => {
    const { source, dockFolderItems } = setup()
    const root = source.folders.value[0]!
    root.shortcutIds = ['member', 'other', 'missing', 'weather', 'site']
    const child = { ...root, id: 'child', parentId: root.id, shortcutIds: [] }
    source.folders.value.push(child, { ...child, id: 'grandchild', parentId: 'child' }, { ...child, id: 'elsewhere' })
    source.homeWorkspaces.value[0]!.itemIds.push('child', 'grandchild')
    source.homeWorkspaces.value[1]!.itemIds.push('elsewhere')
    expect(ids(dockFolderItems(root))).toEqual(['child', 'member', 'site'])
    expect(ids(dockFolderItems(child))).toEqual(['grandchild'])
    source.preferences.value.hiddenLauncherIds = ['member', 'child']
    expect(ids(dockFolderItems(root))).toEqual(['site'])
    source.activeHomeWorkspaceId.value = 'work'
    expect(dockFolderItems(root)).toEqual([])
  })

  it('updates pending badges across the grid, lookup and Dock and clears zero counts', () => {
    const { source, allLauncherItems, launcherById, homeDockItems } = setup()
    source.preferences.value.dockItemIds = ['todos']
    expect(launcherById.value.get('todos')?.badge).toBeUndefined()
    source.todos.value = [
      { id: 'a', title: 'A', done: false },
      { id: 'b', title: 'B', done: true },
    ]
    expect(allLauncherItems.value.find(item => item.id === 'todos')?.badge).toBe(1)
    expect(homeDockItems.value[0]?.badge).toBe(1)
    source.todos.value[1]!.done = false
    expect(launcherById.value.get('todos')?.badge).toBe(2)
    source.todos.value = []
    expect(homeDockItems.value[0]?.badge).toBeUndefined()
  })

  it('applies workspace overrides and caps columns at the inclusive viewport boundaries without saving them', () => {
    const { source, viewport, layoutPreferences, layoutColumns, pageCount } = setup()
    source.homeWorkspaces.value[0]!.layout = { columns: 8, rows: 1, showNames: false }
    expect(layoutPreferences.value).toMatchObject({ ...defaultPreferences, columns: 8, rows: 1, showNames: false })
    for (const [width, columns] of [[480, 4], [481, 5], [780, 5], [781, 8]]) {
      viewport.value.width = width
      expect(layoutColumns.value).toBe(columns)
    }
    source.homeWorkspaces.value[0]!.layout = { columns: 3, rows: 1 }
    viewport.value.width = 480
    expect(layoutColumns.value).toBe(3)
    expect(pageCount.value).toBe(2)
    source.activeHomeWorkspaceId.value = 'work'
    expect(layoutPreferences.value).toEqual(defaultPreferences)
    expect(source.preferences.value).toEqual(defaultPreferences)
  })

  it('projects short, narrow and coarse viewports without rewriting Space preferences', () => {
    const { source, viewport, compact, layoutColumns, layoutPreferences, launchpadPreferences } = setup()
    const layout = { columns: 9, rows: 6 }
    source.homeWorkspaces.value[0]!.layout = layout
    for (const [width, height, coarse, columns, rows] of [
      [320, 568, false, 3, 6], [390, 844, true, 4, 6], [844, 390, false, 5, 2],
      [1024, 768, true, 5, 6], [1440, 900, false, 9, 6],
    ] as const) {
      viewport.value = { width, height, coarse }
      expect(compact.value).toBe(width !== 1440)
      expect(layoutColumns.value).toBe(columns)
      expect(launchpadPreferences.value.rows).toBe(rows)
      expect(layoutPreferences.value).toMatchObject({ columns: 9, rows: 6 })
      expect(source.homeWorkspaces.value[0]!.layout).toEqual({ columns: 9, rows: 6 })
    }
    source.homeWorkspaces.value[0]!.layout!.columns = 2
    viewport.value.coarse = true
    expect(layoutColumns.value).toBe(3)
    viewport.value.coarse = false
    expect(layoutColumns.value).toBe(2)
  })

  it('counts partial and exact pages from visible entries and keeps one page when empty', () => {
    const { source, pageCount, allLauncherItems } = setup()
    source.preferences.value.columns = 2
    source.preferences.value.rows = 1
    expect(pageCount.value).toBe(2)
    source.folders.value = []
    source.homeWorkspaces.value[0]!.itemIds.push('notes')
    expect(allLauncherItems.value).toHaveLength(5)
    expect(pageCount.value).toBe(3)
    source.preferences.value.hiddenLauncherIds = ['notes', 'weather', 'todos']
    expect(pageCount.value).toBe(1)
    source.homeWorkspaces.value[0]!.itemIds = []
    expect(allLauncherItems.value).toEqual([])
    expect(pageCount.value).toBe(1)
  })
})
