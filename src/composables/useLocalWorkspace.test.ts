// @vitest-environment jsdom
import { effectScope } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLayoutDraft } from '../data/layoutEditor'
import { parseWorkspaceBackup } from '../data/backup'
import { defaultFocusTimerState, startFocusTimer } from '../data/focusTimer'
import { getLocalDateKey, maxCompletionDatesPerHabit } from '../data/habits'
import { useLocalWorkspace } from './useLocalWorkspace'

let scope: ReturnType<typeof effectScope> | undefined

afterEach(() => {
  vi.useRealTimers()
  scope?.stop()
  scope = undefined
  localStorage.clear()
})

describe('useLocalWorkspace default shortcut migration', () => {
  it('repairs outdated built-in icon paths without replacing user-selected icons', () => {
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([
      { id: 'lunwenmao', title: '论文猫', url: 'https://www.lunwenmao.com/', color: '#f6f7f8', mark: '猫', icon: 'ebd5cc9193de437e76de2ca1abd2121.png' },
      { id: 'fox', title: '狐猴', url: 'https://www.google.com/', color: '#06b8df', mark: '狐', icon: '24f02a8178e623d22dc563857bf32f8.png' },
      { id: 'infinitytab', title: 'Infinitytab', url: 'https://inftab.com/', color: '#141414', mark: '∞', icon: 'bc545d7b32d3c84c3041ca092fb2689.png' },
      { id: 'jd', title: '京东收藏夹', url: 'https://www.jd.com/', color: '#e9232e', mark: 'JD', icon: 'data:image/png;base64,custom' },
    ]))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    expect(workspace.shortcuts.value.find((item) => item.id === 'lunwenmao')?.icon).toBe('ebd5cc9193bde437e76de2ca1abd2121.png')
    expect(workspace.shortcuts.value.find((item) => item.id === 'fox')?.icon).toBe('24f02a8178e6236d22dc563857bf32f8.png')
    expect(workspace.shortcuts.value.find((item) => item.id === 'infinitytab')?.icon).toBe('bc545d7b32d3dc84c3041ca092fb2689.png')
    expect(workspace.shortcuts.value.find((item) => item.id === 'jd')?.icon).toBe('data:image/png;base64,custom')
  })

  it('does not write shortcuts when no legacy value needs migration', () => {
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([
      { id: 'jd', title: '自定义京东', url: 'https://shop.example/', color: '#abc', mark: 'J', icon: 'custom.png' },
    ]))
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    scope = effectScope()
    scope.run(() => useLocalWorkspace())

    expect(setItem.mock.calls.some(([key]) => key === 'inftab.shortcuts.v1')).toBe(false)
  })

  it('clears migration-only shortcut references when another tab clears local storage', async () => {
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([
      { id: 'legacy-custom-link', title: 'Legacy link', url: 'https://example.com/', color: '#abc', mark: 'L' },
    ]))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    expect(workspace.homeWorkspaces.value[0]?.itemIds).toContain('legacy-custom-link')

    localStorage.clear()
    window.dispatchEvent(new StorageEvent('storage', { key: null, oldValue: null, newValue: null }))
    await vi.waitFor(() => expect(workspace.shortcuts.value.some((shortcut) => shortcut.id === 'legacy-custom-link')).toBe(false))

    expect(workspace.homeWorkspaces.value[0]?.itemIds).not.toContain('legacy-custom-link')
    expect(workspace.homeWorkspaces.value[0]?.id).toBe('default')
  })

  it('does not rewrite corrupt shortcuts or clean valid associations on startup', async () => {
    vi.useFakeTimers()
    const shortcutsKey = 'inftab.shortcuts.v1'
    const foldersKey = 'inftab.folders.v1'
    const orderKey = 'inftab.launcher-order.v1'
    const preferencesKey = 'inftab.preferences.v1'
    const corruptShortcuts = '{broken-shortcuts'
    const folder = { id: 'recovery-folder', title: '保留文件夹', shortcutIds: ['recovery-shortcut'], color: '#369', mark: 'R' }
    const folderValue = JSON.stringify([folder])
    const orderValue = JSON.stringify(['recovery-shortcut'])
    const preferencesValue = JSON.stringify({ dockItemIds: ['recovery-shortcut'] })
    localStorage.setItem(shortcutsKey, corruptShortcuts)
    localStorage.setItem(foldersKey, folderValue)
    localStorage.setItem(orderKey, orderValue)
    localStorage.setItem(preferencesKey, preferencesValue)

    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    expect(workspace.folders.value[0]?.shortcutIds).toEqual(['recovery-shortcut'])
    expect(workspace.launcherOrder.value).toContain('recovery-shortcut')
    expect(workspace.preferences.value.dockItemIds).toContain('recovery-shortcut')
    await vi.advanceTimersByTimeAsync(200)
    expect(localStorage.getItem(shortcutsKey)).toBe(corruptShortcuts)
    expect(localStorage.getItem(foldersKey)).toBe(folderValue)
    expect(localStorage.getItem(orderKey)).toBe(orderValue)
    expect(localStorage.getItem(preferencesKey)).toBe(preferencesValue)

    window.dispatchEvent(new Event('pagehide'))
    expect(localStorage.getItem(shortcutsKey)).toBe(corruptShortcuts)

    const previousVisibilityState = document.visibilityState
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(localStorage.getItem(shortcutsKey)).toBe(corruptShortcuts)
    scope.stop()
    expect(localStorage.getItem(shortcutsKey)).toBe(corruptShortcuts)
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: previousVisibilityState })
  })

  it('persists an explicit shortcut edit after corrupt startup data', async () => {
    vi.useFakeTimers()
    localStorage.setItem('inftab.shortcuts.v1', '{broken-shortcuts')
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const shortcut = { id: 'recovered-shortcut', title: '恢复入口', url: 'https://recovered.example/', color: '#abc', mark: 'R' }

    expect(workspace.saveShortcut(shortcut)).toBe(true)
    await vi.advanceTimersByTimeAsync(180)

    expect(JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]')).toContainEqual(shortcut)
  })

  it('persists fallback shortcuts after the first explicit folder save when the key is missing', async () => {
    vi.useFakeTimers()
    localStorage.removeItem('inftab.shortcuts.v1')
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const folder = { id: 'first-folder', title: '首次文件夹', shortcutIds: [], color: '#369', mark: 'F' }

    expect(workspace.saveFolder(folder)).toBe(true)
    await vi.advanceTimersByTimeAsync(180)

    expect(setItem.mock.calls.filter(([key]) => key === 'inftab.shortcuts.v1')).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem('inftab.shortcuts.v1') ?? '[]')).toHaveLength(workspace.shortcuts.value.length)
  })

  it('does not overwrite corrupt shortcut bytes when saving a folder', async () => {
    vi.useFakeTimers()
    const corruptShortcuts = '{broken-shortcuts'
    localStorage.setItem('inftab.shortcuts.v1', corruptShortcuts)
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    expect(workspace.saveFolder({ id: 'safe-folder', title: '安全文件夹', shortcutIds: [], color: '#369', mark: 'F' })).toBe(true)
    await vi.advanceTimersByTimeAsync(180)

    expect(localStorage.getItem('inftab.shortcuts.v1')).toBe(corruptShortcuts)
  })

  it('ignores wrong remote top-level types for collections and references', async () => {
    const shortcut = { id: 'remote-shortcut', title: 'Remote shortcut', url: 'https://remote.example/', color: '#abc', mark: 'R' }
    const note = { id: 'remote-note', title: 'Remote note', body: 'Saved body', updatedAt: 1 }
    const shortcutValue = JSON.stringify([shortcut])
    const noteValue = JSON.stringify([note])
    localStorage.setItem('inftab.shortcuts.v1', shortcutValue)
    localStorage.setItem('inftab.notes.v1', noteValue)
    localStorage.setItem('inftab.active-note.v1', JSON.stringify(note.id))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    window.dispatchEvent(new StorageEvent('storage', {
      key: 'inftab.shortcuts.v1', oldValue: shortcutValue, newValue: JSON.stringify({ broken: true }),
    }))
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'inftab.notes.v1', oldValue: noteValue, newValue: JSON.stringify('broken'),
    }))
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'inftab.active-note.v1', oldValue: JSON.stringify(note.id), newValue: JSON.stringify({ broken: true }),
    }))
    await vi.waitFor(() => {
      expect(workspace.shortcuts.value).toEqual([shortcut])
      expect(workspace.notes.value).toEqual([note])
      expect(workspace.activeNoteId.value).toBe(note.id)
    })

    const replacementShortcut = { id: 'replacement-shortcut', title: 'Replacement', url: 'https://replacement.example/', color: '#369', mark: 'N' }
    const replacementValue = JSON.stringify([replacementShortcut])
    localStorage.setItem('inftab.shortcuts.v1', replacementValue)
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'inftab.shortcuts.v1', oldValue: shortcutValue, newValue: replacementValue,
    }))
    await vi.waitFor(() => expect(workspace.shortcuts.value).toEqual([replacementShortcut]))
  })
})

describe('useLocalWorkspace default shortcut URL migration', () => {
  it('repairs known placeholder targets while preserving custom destinations', () => {
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([
      { id: 'fox', title: 'Lemur', url: 'https://www.google.com/', color: '#06b8df', mark: 'F' },
      { id: 'games', title: 'Games', url: 'https://inftab.com/', color: '#f7f7f7', mark: 'G' },
      { id: 'infinitytab', title: 'Infinity', url: 'https://inftab.com/', color: '#141414', mark: 'I' },
      { id: 'jd', title: 'My store', url: 'https://shop.example/', color: '#e9232e', mark: 'J' },
    ]))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    expect(workspace.shortcuts.value.find((item) => item.id === 'fox')?.url).toBe('https://www.lemurbrowser.com/app/zh/')
    expect(workspace.shortcuts.value.find((item) => item.id === 'games')?.url).toBe('https://games.inftab.com/')
    expect(workspace.shortcuts.value.find((item) => item.id === 'infinitytab')?.url).toBe('https://www.infinitytab.com/')
    expect(workspace.shortcuts.value.find((item) => item.id === 'jd')?.url).toBe('https://shop.example/')
  })
})

describe('useLocalWorkspace launcher ordering', () => {
  it('keeps a folder member when its shortcut storage event arrives later', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const shortcut = { id: 'out-of-order-folder-shortcut', title: 'Out of order', url: 'https://example.com/', color: '#abc', mark: 'O' }
    const folder = { id: 'out-of-order-folder', title: 'Work', shortcutIds: [shortcut.id], color: '#369', mark: '▣' }
    const shortcutKey = 'inftab.shortcuts.v1'
    const folderKey = 'inftab.folders.v1'
    const shortcutsBefore = JSON.stringify(workspace.shortcuts.value)
    const foldersBefore = JSON.stringify(workspace.folders.value)
    const foldersAfter = JSON.stringify([...workspace.folders.value, folder])
    const shortcutsAfter = JSON.stringify([...workspace.shortcuts.value, shortcut])

    localStorage.setItem(folderKey, foldersAfter)
    window.dispatchEvent(new StorageEvent('storage', { key: folderKey, oldValue: foldersBefore, newValue: foldersAfter }))
    await vi.waitFor(() => expect(workspace.folders.value).toContainEqual(folder))

    localStorage.setItem(shortcutKey, shortcutsAfter)
    window.dispatchEvent(new StorageEvent('storage', { key: shortcutKey, oldValue: shortcutsBefore, newValue: shortcutsAfter }))
    await vi.waitFor(() => expect(workspace.shortcuts.value).toContainEqual(shortcut))
    await vi.waitFor(() => expect(workspace.folders.value).toContainEqual(folder))
  })

  it('restores launcher order when the order update arrives before its shortcut record', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const shortcut = { id: 'out-of-order-shortcut', title: 'Out of order', url: 'https://example.com/', color: '#abc', mark: 'O' }
    const originalOrder = [...workspace.launcherOrder.value]
    const originalShortcuts = [...workspace.shortcuts.value]
    const orderKey = 'inftab.launcher-order.v1'
    const shortcutsKey = 'inftab.shortcuts.v1'
    const orderBefore = JSON.stringify(originalOrder)
    const shortcutsBefore = JSON.stringify(originalShortcuts)
    const orderAfter = JSON.stringify([...originalOrder, shortcut.id])
    const shortcutsAfter = JSON.stringify([...originalShortcuts, shortcut])

    localStorage.setItem(orderKey, orderAfter)
    window.dispatchEvent(new StorageEvent('storage', { key: orderKey, oldValue: orderBefore, newValue: orderAfter }))
    await vi.waitFor(() => expect(workspace.launcherOrder.value).not.toContain(shortcut.id))

    localStorage.setItem(shortcutsKey, shortcutsAfter)
    window.dispatchEvent(new StorageEvent('storage', { key: shortcutsKey, oldValue: shortcutsBefore, newValue: shortcutsAfter }))
    await vi.waitFor(() => expect(workspace.shortcuts.value).toContainEqual(shortcut))
    await vi.waitFor(() => expect(workspace.launcherOrder.value).toContain(shortcut.id))
  })

  it('preserves hidden launcher positions while reordering visible items', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const originalOrder = [...workspace.launcherOrder.value]
    const hiddenIds = new Set(['weather', 'calendar'])
    const visibleIds = originalOrder.filter((id) => !hiddenIds.has(id))

    workspace.reorderLauncherItems('todos', 'settings', visibleIds)

    const nextVisibleIds = workspace.launcherOrder.value.filter((id) => !hiddenIds.has(id))
    const expectedVisibleIds = [...visibleIds]
    const todosIndex = expectedVisibleIds.indexOf('todos')
    expectedVisibleIds.splice(todosIndex, 1)
    expectedVisibleIds.splice(expectedVisibleIds.indexOf('settings'), 0, 'todos')
    expect(nextVisibleIds).toEqual(expectedVisibleIds)
    expect(workspace.launcherOrder.value.indexOf('weather')).toBe(originalOrder.indexOf('weather'))
    expect(workspace.launcherOrder.value.indexOf('calendar')).toBe(originalOrder.indexOf('calendar'))
  })
})

describe('useLocalWorkspace home workspaces', () => {
  it('keeps a pending active workspace when its workspace-list event arrives later', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const workspaceId = 'remote-workspace'
    const activeKey = 'inftab.active-home-workspace.v1'
    const workspacesKey = 'inftab.home-workspaces.v1'
    const activeBefore = JSON.stringify(workspace.activeHomeWorkspaceId.value)
    const activeAfter = JSON.stringify(workspaceId)
    const workspacesBefore = JSON.stringify(workspace.homeWorkspaces.value)
    const intermediateWorkspaces = JSON.stringify([...workspace.homeWorkspaces.value, { id: 'unrelated-workspace', name: 'Other', itemIds: [] }])
    const workspacesAfter = JSON.stringify([
      ...workspace.homeWorkspaces.value,
      { id: 'unrelated-workspace', name: 'Other', itemIds: [] },
      { id: workspaceId, name: 'Remote', itemIds: [] },
    ])

    localStorage.setItem(activeKey, activeAfter)
    window.dispatchEvent(new StorageEvent('storage', { key: activeKey, oldValue: activeBefore, newValue: activeAfter }))
    await vi.waitFor(() => expect(workspace.activeHomeWorkspaceId.value).toBe(workspaceId))

    localStorage.setItem(workspacesKey, intermediateWorkspaces)
    window.dispatchEvent(new StorageEvent('storage', { key: workspacesKey, oldValue: workspacesBefore, newValue: intermediateWorkspaces }))
    await vi.waitFor(() => expect(workspace.homeWorkspaces.value.map((item) => item.id)).toContain('unrelated-workspace'))
    expect(workspace.activeHomeWorkspaceId.value).toBe(workspaceId)

    localStorage.setItem(workspacesKey, workspacesAfter)
    window.dispatchEvent(new StorageEvent('storage', { key: workspacesKey, oldValue: intermediateWorkspaces, newValue: workspacesAfter }))
    await vi.waitFor(() => expect(workspace.homeWorkspaces.value.map((item) => item.id)).toContain(workspaceId))
    expect(workspace.activeHomeWorkspaceId.value).toBe(workspaceId)
  })

  it('repairs an active workspace id that does not arrive in the workspace list', async () => {
    vi.useFakeTimers()
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    workspace.activeHomeWorkspaceId.value = 'never-arrives'
    expect(workspace.activeHomeWorkspaceId.value).toBe('never-arrives')
    await vi.advanceTimersByTimeAsync(500)

    expect(workspace.activeHomeWorkspaceId.value).toBe('default')
  })

  it('creates isolated launcher groups and returns removed workspace links to the homepage', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const defaultWorkspace = workspace.homeWorkspaces.value[0]!
    const isolatedId = workspace.createHomeWorkspace('工作学习')!
    const link = { id: 'workspace-link', title: 'Private link', url: 'https://example.com/', color: '#abc', mark: 'P' }

    expect(workspace.homeWorkspaces.value.find((item) => item.id === isolatedId)?.itemIds).not.toContain(link.id)
    expect(workspace.saveShortcut(link)).toBe(true)
    expect(workspace.homeWorkspaces.value.find((item) => item.id === isolatedId)?.itemIds).toContain(link.id)
    expect(workspace.homeWorkspaces.value.find((item) => item.id === defaultWorkspace.id)?.itemIds).not.toContain(link.id)
    expect(workspace.removeHomeWorkspace(isolatedId)).toBe(true)
    expect(workspace.homeWorkspaces.value.find((item) => item.id === defaultWorkspace.id)?.itemIds).toContain(link.id)
    expect(workspace.activeHomeWorkspaceId.value).toBe(defaultWorkspace.id)
  })

  it('round-trips workspace tabs through backup and migrates an older backup', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const id = workspace.createHomeWorkspace('娱乐')!
    const link = { id: 'entertainment-link', title: 'Games', url: 'https://games.example/', color: '#abc', mark: 'G' }
    workspace.saveShortcut(link)
    const backup = parseWorkspaceBackup(workspace.createBackup())

    expect(backup.activeHomeWorkspaceId).toBe(id)
    expect(backup.homeWorkspaces?.find((item) => item.id === id)?.itemIds).toContain(link.id)
    workspace.removeHomeWorkspace(id)
    await workspace.restoreBackup(backup, 'replace')
    expect(workspace.activeHomeWorkspaceId.value).toBe(id)
    expect(workspace.homeWorkspaces.value.find((item) => item.id === id)?.itemIds).toContain(link.id)

    const olderBackup = { ...backup }
    delete olderBackup.homeWorkspaces
    delete olderBackup.activeHomeWorkspaceId
    await workspace.restoreBackup(parseWorkspaceBackup(olderBackup), 'replace')
    expect(workspace.homeWorkspaces.value).toHaveLength(1)
    expect(workspace.homeWorkspaces.value[0]?.itemIds).toContain(link.id)
  })

  it('uses the same strict URL precheck for backup preview and actual recovery', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const before = JSON.stringify({ ...workspace.createBackup(), exportedAt: '' })
    const incoming = workspace.createBackup()
    incoming.shortcuts = [{ id: 'too-long', title: 'Too long', url: `https://example.com/${'é'.repeat(340)}`, color: '#abc', mark: 'T' }]

    const result = await workspace.restoreBackup(incoming, 'replace')

    expect(result).toContain('超长网址')
    expect(JSON.stringify({ ...workspace.createBackup(), exportedAt: '' })).toBe(before)
  })

  it('reorders workspace tabs while keeping the homepage first and the active group unchanged', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const firstId = workspace.createHomeWorkspace('第一个')!
    const secondId = workspace.createHomeWorkspace('第二个')!

    expect(workspace.moveHomeWorkspace(firstId, -1)).toBe(false)
    expect(workspace.moveHomeWorkspace('default', 1)).toBe(false)
    expect(workspace.moveHomeWorkspace(firstId, 1)).toBe(true)
    expect(workspace.homeWorkspaces.value.map((item) => item.id)).toEqual(['default', secondId, firstId])
    expect(workspace.activeHomeWorkspaceId.value).toBe(secondId)
    expect(workspace.moveHomeWorkspace(firstId, 1)).toBe(false)
  })

  it('round-trips the reordered workspace tab order through backups', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const firstId = workspace.createHomeWorkspace('第一个')!
    const activeId = workspace.createHomeWorkspace('第二个')!
    expect(workspace.moveHomeWorkspace(firstId, 1)).toBe(true)

    const backup = parseWorkspaceBackup(workspace.createBackup())
    const expectedOrder = ['default', activeId, firstId]
    expect(backup.homeWorkspaces?.map((item) => item.id)).toEqual(expectedOrder)

    await workspace.restoreBackup(backup, 'replace')

    expect(workspace.homeWorkspaces.value.map((item) => item.id)).toEqual(expectedOrder)
    expect(workspace.activeHomeWorkspaceId.value).toBe(activeId)
  })

  it('merges imported workspace groups without dropping the current active group', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const currentId = workspace.createHomeWorkspace('本机工作区')!
    const backup = workspace.createBackup()
    backup.shortcuts = [...backup.shortcuts, { id: 'remote-link', title: 'Remote', url: 'https://remote.example/', color: '#abc', mark: 'R' }]
    backup.launcherOrder = [...backup.launcherOrder, 'remote-link']
    backup.homeWorkspaces = [
      { id: 'default', name: '主页', itemIds: [] },
      { id: 'remote-space', name: '远程工作区', itemIds: ['remote-link'] },
    ]
    backup.activeHomeWorkspaceId = 'missing-workspace'

    expect(await workspace.restoreBackup(backup, 'merge')).toBeUndefined()
    expect(workspace.homeWorkspaces.value.map((item) => item.id)).toContain(currentId)
    expect(workspace.homeWorkspaces.value.map((item) => item.id)).toContain('remote-space')
    expect(workspace.activeHomeWorkspaceId.value).toBe(currentId)
    expect(workspace.homeWorkspaces.value.find((item) => item.id === 'remote-space')?.itemIds).toContain('remote-link')
  })

  it('keeps an explicitly owned entry when replacing from nineteen non-default workspaces', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const incoming = workspace.createBackup()
    incoming.shortcuts = [...incoming.shortcuts, { id: 'owned-link', title: 'Owned', url: 'https://owned.example/', color: '#abc', mark: 'O' }]
    incoming.launcherOrder = [...incoming.launcherOrder, 'owned-link']
    incoming.homeWorkspaces = Array.from({ length: 19 }, (_, index) => ({
      id: `remote-space-${index}`,
      name: `远程 ${index}`,
      itemIds: index === 0 ? ['owned-link'] : [],
    }))

    expect(await workspace.restoreBackup(incoming, 'replace')).toBeUndefined()
    expect(workspace.homeWorkspaces.value).toHaveLength(20)
    expect(workspace.homeWorkspaces.value.find((item) => item.id === 'remote-space-0')?.itemIds).toContain('owned-link')
    expect(workspace.homeWorkspaces.value.find((item) => item.id === 'default')?.itemIds).not.toContain('owned-link')
  })

  it('keeps backup ownership deterministic in merge and follows folder members', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const incoming = workspace.createBackup()
    incoming.shortcuts = [...incoming.shortcuts,
      { id: 'merge-link', title: 'Merge link', url: 'https://merge.example/', color: '#abc', mark: 'M' },
    ]
    incoming.folders = [{ id: 'merge-folder', title: 'Merge folder', shortcutIds: ['merge-link'], color: '#abc', mark: 'F' }]
    incoming.launcherOrder = ['merge-folder', 'merge-link']
    incoming.homeWorkspaces = [{ id: 'remote-space', name: '远程', itemIds: ['merge-folder'] }]

    expect(await workspace.restoreBackup(incoming, 'merge')).toBeUndefined()
    const remote = workspace.homeWorkspaces.value.find((item) => item.id === 'remote-space')
    expect(remote?.itemIds).toEqual(expect.arrayContaining(['merge-folder', 'merge-link']))
    expect(workspace.homeWorkspaces.value.find((item) => item.id === 'default')?.itemIds).not.toContain('merge-link')
  })

  it('rejects a twenty-workspace import without changing any live state', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const before = JSON.stringify({ ...workspace.createBackup(), exportedAt: '' })
    const incoming = workspace.createBackup()
    incoming.homeWorkspaces = Array.from({ length: 20 }, (_, index) => ({ id: `overflow-${index}`, name: `溢出 ${index}`, itemIds: [] }))

    expect(await workspace.restoreBackup(incoming, 'replace')).toMatch(/20 个非默认工作区.*缺少默认工作区/)
    expect(JSON.stringify({ ...workspace.createBackup(), exportedAt: '' })).toBe(before)
  })

  it('keeps locally and remotely created workspaces when both tabs edit at once', async () => {
    vi.useFakeTimers()
    const storageKey = 'inftab.home-workspaces.v1'
    const initial = JSON.stringify([{ id: 'default', name: '主页', itemIds: [] }])
    localStorage.setItem(storageKey, initial)
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const localId = workspace.createHomeWorkspace('本机新建')!
    const external = JSON.stringify([
      { id: 'default', name: '主页', itemIds: [] },
      { id: 'remote-space', name: '另一标签页', itemIds: [] },
    ])
    localStorage.setItem(storageKey, external)

    window.dispatchEvent(new StorageEvent('storage', { key: storageKey, oldValue: initial, newValue: external }))

    await vi.waitFor(() => expect(workspace.homeWorkspaces.value.map((item) => item.id)).toContain('remote-space'))
    expect(workspace.homeWorkspaces.value.map((item) => item.id)).toContain(localId)
    await vi.advanceTimersByTimeAsync(180)
    expect(JSON.parse(localStorage.getItem(storageKey) ?? '[]').map((item: { id: string }) => item.id)).toEqual(
      expect.arrayContaining([localId, 'remote-space']),
    )
  })

  it('merges a remote workspace creation and honors its order during a concurrent local reorder', async () => {
    vi.useFakeTimers()
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const firstId = workspace.createHomeWorkspace('第一个')!
    const activeId = workspace.createHomeWorkspace('第二个')!
    await vi.advanceTimersByTimeAsync(180)

    const storageKey = 'inftab.home-workspaces.v1'
    const previous = localStorage.getItem(storageKey)!
    expect(workspace.moveHomeWorkspace(firstId, 1)).toBe(true)

    const externalWorkspaces = JSON.parse(previous) as { id: string; name: string; itemIds: string[] }[]
    externalWorkspaces.push({ id: 'remote-space', name: '另一标签页', itemIds: [] })
    const external = JSON.stringify(externalWorkspaces)
    localStorage.setItem(storageKey, external)
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey, oldValue: previous, newValue: external }))

    await vi.waitFor(() => expect(workspace.homeWorkspaces.value.map((item) => item.id)).toEqual(['default', firstId, activeId, 'remote-space']))
    expect(workspace.homeWorkspaces.value.map((item) => item.id)).toEqual(['default', firstId, activeId, 'remote-space'])
    expect(workspace.activeHomeWorkspaceId.value).toBe(activeId)
    await vi.advanceTimersByTimeAsync(180)
    expect(JSON.parse(localStorage.getItem(storageKey) ?? '[]').map((item: { id: string }) => item.id))
      .toEqual(['default', firstId, activeId, 'remote-space'])
  })

  it('keeps one deterministic owner when the same shortcut moves differently in two tabs', async () => {
    vi.useFakeTimers()
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const originalWorkspaceId = workspace.createHomeWorkspace('原位置')!
    const localWorkspaceId = workspace.createHomeWorkspace('本机移动')!
    const externalWorkspaceId = workspace.createHomeWorkspace('另一标签页移动')!
    const shortcut = { id: 'shared-move', title: 'Shared', url: 'https://shared.example/', color: '#abc', mark: 'S' }
    workspace.saveShortcut(shortcut, originalWorkspaceId)
    await vi.advanceTimersByTimeAsync(180)

    const storageKey = 'inftab.home-workspaces.v1'
    const previous = localStorage.getItem(storageKey)!
    workspace.saveShortcut(shortcut, localWorkspaceId)

    const externalWorkspaces = JSON.parse(previous) as { id: string; itemIds: string[] }[]
    const original = externalWorkspaces.find((item) => item.id === originalWorkspaceId)!
    const externalTarget = externalWorkspaces.find((item) => item.id === externalWorkspaceId)!
    original.itemIds = original.itemIds.filter((id) => id !== shortcut.id)
    externalTarget.itemIds.push(shortcut.id)
    const external = JSON.stringify(externalWorkspaces)
    localStorage.setItem(storageKey, external)
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey, oldValue: previous, newValue: external }))

    await vi.waitFor(() => expect(workspace.homeWorkspaces.value
      .filter((item) => item.itemIds.includes(shortcut.id)).map((item) => item.id)).toEqual([externalWorkspaceId]))
  })

  it('returns a concurrent new shortcut to the homepage when its workspace is deleted elsewhere', async () => {
    vi.useFakeTimers()
    const storageKey = 'inftab.home-workspaces.v1'
    const previous = JSON.stringify([
      { id: 'default', name: '主页', itemIds: [] },
      { id: 'temporary-space', name: '临时工作区', itemIds: [] },
    ])
    localStorage.setItem(storageKey, previous)
    localStorage.setItem('inftab.shortcuts.v1', '[]')
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const shortcut = { id: 'concurrent-link', title: '并发入口', url: 'https://concurrent.example/', color: '#abc', mark: 'C' }

    expect(workspace.saveShortcut(shortcut, 'temporary-space')).toBe(true)
    const external = JSON.stringify([{ id: 'default', name: '主页', itemIds: [] }])
    localStorage.setItem(storageKey, external)
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey, oldValue: previous, newValue: external }))
    await vi.waitFor(() => expect(workspace.homeWorkspaces.value.find((item) => item.id === 'default')?.itemIds).toContain(shortcut.id))

    expect(workspace.shortcuts.value).toContainEqual(shortcut)
    expect(workspace.homeWorkspaces.value.some((item) => item.itemIds.includes(shortcut.id))).toBe(true)
    await vi.advanceTimersByTimeAsync(180)
    const persisted = JSON.parse(localStorage.getItem(storageKey) ?? '[]') as { id: string; itemIds: string[] }[]
    expect(persisted.find((item) => item.id === 'default')?.itemIds).toContain(shortcut.id)
  })

  it('merges separate shortcut moves made concurrently in different workspaces', async () => {
    vi.useFakeTimers()
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const firstWorkspaceId = workspace.createHomeWorkspace('第一组')!
    const firstShortcut = { id: 'first-workspace-link', title: 'First', url: 'https://first.example/', color: '#abc', mark: 'F' }
    workspace.saveShortcut(firstShortcut, firstWorkspaceId)
    const secondWorkspaceId = workspace.createHomeWorkspace('第二组')!
    const secondShortcut = { id: 'second-workspace-link', title: 'Second', url: 'https://second.example/', color: '#abc', mark: 'S' }
    workspace.saveShortcut(secondShortcut, secondWorkspaceId)
    await vi.advanceTimersByTimeAsync(180)

    const storageKey = 'inftab.home-workspaces.v1'
    const previous = localStorage.getItem(storageKey)!
    workspace.saveShortcut(firstShortcut, 'default')
    const externalWorkspaces = JSON.parse(previous) as { id: string; itemIds: string[] }[]
    const externalDefault = externalWorkspaces.find((item) => item.id === 'default')!
    const externalSecond = externalWorkspaces.find((item) => item.id === secondWorkspaceId)!
    externalDefault.itemIds.push(secondShortcut.id)
    externalSecond.itemIds = externalSecond.itemIds.filter((id) => id !== secondShortcut.id)
    const external = JSON.stringify(externalWorkspaces)
    localStorage.setItem(storageKey, external)
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey, oldValue: previous, newValue: external }))

    await vi.waitFor(() => {
      const itemIds = workspace.homeWorkspaces.value.find((item) => item.id === 'default')?.itemIds ?? []
      expect(itemIds).toEqual(expect.arrayContaining([firstShortcut.id, secondShortcut.id]))
    })
    const defaultItems = workspace.homeWorkspaces.value.find((item) => item.id === 'default')?.itemIds ?? []
    expect(defaultItems).toEqual(expect.arrayContaining([firstShortcut.id, secondShortcut.id]))
    expect(workspace.homeWorkspaces.value.find((item) => item.id === firstWorkspaceId)?.itemIds).not.toContain(firstShortcut.id)
    expect(workspace.homeWorkspaces.value.find((item) => item.id === secondWorkspaceId)?.itemIds).not.toContain(secondShortcut.id)
    await vi.advanceTimersByTimeAsync(180)
    const persistedWorkspaces = JSON.parse(localStorage.getItem(storageKey) ?? '[]') as { id: string; itemIds: string[] }[]
    expect(persistedWorkspaces.find((item) => item.id === 'default')?.itemIds)
      .toEqual(expect.arrayContaining([firstShortcut.id, secondShortcut.id]))
  })

  it('rejects workspace overflow merges before changing any local data', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    for (let index = 1; index < 20; index += 1) workspace.createHomeWorkspace(`本机 ${index}`)
    const backup = workspace.createBackup()
    backup.homeWorkspaces = [
      { id: 'default', name: '主页', itemIds: [] },
      ...Array.from({ length: 19 }, (_, index) => ({ id: `remote-space-${index}`, name: `远程 ${index}`, itemIds: [] })),
    ]
    backup.activeHomeWorkspaceId = 'missing-workspace'
    const previousShortcutIds = workspace.shortcuts.value.map((item) => item.id)

    expect(await workspace.restoreBackup(backup, 'merge')).toMatch(/工作区将超过数量上限/)
    expect(workspace.homeWorkspaces.value).toHaveLength(20)
    expect(workspace.shortcuts.value.map((item) => item.id)).toEqual(previousShortcutIds)
  })
})

describe('useLocalWorkspace bulk shortcut import', () => {
  it('adds a batch atomically to the selected workspace and preserves launcher order', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const targetWorkspace = workspace.createHomeWorkspace('导入书签')!
    const beforeOrder = [...workspace.launcherOrder.value]
    const batch = [
      { id: 'bookmark-one', title: 'One', url: 'https://one.example/', color: '#3d82f6', mark: 'O' },
      { id: 'bookmark-two', title: 'Two', url: 'https://two.example/', color: '#3d82f6', mark: 'T' },
    ]

    expect(workspace.addShortcuts(batch, targetWorkspace)).toBe(true)
    expect(workspace.shortcuts.value.slice(-2)).toEqual(batch)
    expect(workspace.launcherOrder.value).toEqual([...beforeOrder, 'bookmark-one', 'bookmark-two'])
    expect(workspace.homeWorkspaces.value.find((item) => item.id === targetWorkspace)?.itemIds).toEqual(expect.arrayContaining(['bookmark-one', 'bookmark-two']))
    expect(workspace.homeWorkspaces.value.find((item) => item.id === 'default')?.itemIds).not.toContain('bookmark-one')
  })

  it('rejects invalid, duplicate, conflicting, or over-capacity batches without partial changes', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const existingShortcut = workspace.shortcuts.value[0]!
    const one = { id: 'new-bookmark', title: 'One', url: 'https://one.example/', color: '#3d82f6', mark: 'O' }
    const beforeShortcuts = [...workspace.shortcuts.value]
    const beforeOrder = [...workspace.launcherOrder.value]
    const beforeMembership = workspace.homeWorkspaces.value.map((item) => ({ ...item, itemIds: [...item.itemIds] }))

    expect(workspace.addShortcuts([one, { ...one, id: 'second', url: 'javascript:alert(1)' }])).toBe(false)
    expect(workspace.addShortcuts([one, { ...one, url: 'https://different.example/' }])).toBe(false)
    expect(workspace.addShortcuts([{ ...one, id: existingShortcut.id }])).toBe(false)
    expect(workspace.shortcuts.value).toEqual(beforeShortcuts)
    expect(workspace.launcherOrder.value).toEqual(beforeOrder)
    expect(workspace.homeWorkspaces.value).toEqual(beforeMembership)
    workspace.shortcuts.value = Array.from({ length: 499 }, (_, index) => ({
      id: 'at-capacity-' + index, title: 'Shortcut ' + index, url: `https://capacity-${index}.example/`, color: '#abc', mark: 'S',
    }))
    const fullBefore = [...workspace.shortcuts.value]
    const fullOrderBefore = [...workspace.launcherOrder.value]
    expect(workspace.addShortcuts([one, { ...one, id: 'last' }])).toBe(false)
    expect(workspace.shortcuts.value).toEqual(fullBefore)
    expect(workspace.launcherOrder.value).toEqual(fullOrderBefore)
    expect(workspace.homeWorkspaces.value).toEqual(beforeMembership)
  })
})

describe('useLocalWorkspace focus timer', () => {
  it('shares timer actions with panels and includes the state in backups', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const now = Date.now()
    await workspace.setFocusDuration(50)
    await workspace.startFocusTimer()
    expect(workspace.focusTimer.value.endsAt).toBeGreaterThan(now)
    expect(workspace.focusTimer.value.focusMinutes).toBe(50)

    const backup = parseWorkspaceBackup(workspace.createBackup())
    expect(backup.focusTimer).toMatchObject({ focusMinutes: 50, endsAt: workspace.focusTimer.value.endsAt })

    await workspace.resetFocusTimer()
    await workspace.restoreBackup(backup, 'replace')
    expect(workspace.focusTimer.value).toEqual(backup.focusTimer)
  })

  it('applies a duration change before a start action dispatched immediately after it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-12T04:00:00.000Z'))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    const changeDuration = workspace.setFocusDuration(50)
    const startTimer = workspace.startFocusTimer()
    await Promise.all([changeDuration, startTimer])

    expect(workspace.focusTimer.value.focusMinutes).toBe(50)
    expect(workspace.focusTimer.value.endsAt! - Date.now()).toBe(50 * 60_000)
  })

  it('defaults the timer when replacing from an older backup without timer data', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    workspace.focusTimer.value = startFocusTimer(defaultFocusTimerState, Date.now())
    const backup = workspace.createBackup()
    delete backup.focusTimer
    await workspace.restoreBackup(backup, 'replace')
    expect(workspace.focusTimer.value).toEqual(defaultFocusTimerState)
  })
})

describe('useLocalWorkspace habits', () => {
  it('stores local-day check-ins and carries them through backup replacement', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-12T04:00:00.000Z'))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    workspace.addHabit('  阅读  ')
    const habit = workspace.habits.value[0]!
    expect(habit.title).toBe('阅读')
    workspace.toggleHabitToday(habit.id)
    expect(workspace.habits.value[0]?.completedDates).toEqual([getLocalDateKey()])

    const backup = parseWorkspaceBackup(workspace.createBackup())
    expect(backup.habits).toEqual(workspace.habits.value)
    workspace.removeHabit(habit.id)
    expect(workspace.habits.value).toEqual([])
    expect(await workspace.restoreBackup(backup, 'replace')).toBeUndefined()
    expect(workspace.habits.value).toEqual(backup.habits)
  })

  it('keeps habit history bounded while retaining the newest check-in', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-12T12:00:00.000Z'))
    const completedDates = Array.from({ length: maxCompletionDatesPerHabit }, (_, index) => {
      const date = new Date(Date.UTC(2016, 0, 1 + index))
      return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
    })
    localStorage.setItem('inftab.habits.v1', JSON.stringify([{ id: 'read', title: '阅读', completedDates }]))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    workspace.toggleHabitToday('read')

    const updated = workspace.habits.value[0]!
    expect(updated.completedDates).toHaveLength(maxCompletionDatesPerHabit)
    expect(updated.completedDates).toContain(getLocalDateKey())
    expect(updated.completedDates[0]).not.toBe(completedDates[0])
  })
})

describe('useLocalWorkspace shortcut id validation', () => {
  it('does not let a custom shortcut replace a built-in launcher entry', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const existingShortcuts = [...workspace.shortcuts.value]

    expect(workspace.saveShortcut({ id: 'weather', title: 'Replacement', url: 'https://example.com/', color: '#abc', mark: 'R' })).toBe(false)
    expect(workspace.shortcuts.value).toEqual(existingShortcuts)
  })

  it('rejects a shortcut that reuses an existing folder ID without changing launcher state', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const folder = { id: 'shared-launcher-id', title: 'Existing folder', shortcutIds: [], color: '#abc', mark: 'F' }
    expect(workspace.saveFolder(folder)).toBe(true)
    const beforeOrder = [...workspace.launcherOrder.value]
    const beforeWorkspaces = workspace.homeWorkspaces.value.map((item) => ({ ...item, itemIds: [...item.itemIds] }))

    expect(workspace.saveShortcut({ id: folder.id, title: 'Conflicting shortcut', url: 'https://example.com/', color: '#abc', mark: 'S' })).toBe(false)

    expect(workspace.shortcuts.value.some((item) => item.id === folder.id)).toBe(false)
    expect(workspace.folders.value).toEqual([folder])
    expect(workspace.launcherOrder.value).toEqual(beforeOrder)
    expect(workspace.homeWorkspaces.value).toEqual(beforeWorkspaces)
  })
})

describe('useLocalWorkspace dock references', () => {
  it('removes deleted shortcuts and folders from the persistent dock', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const shortcut = { id: 'dock-shortcut', title: 'Link', url: 'https://example.com/', color: '#abc', mark: 'L' }
    const folder = { id: 'dock-folder', title: 'Folder', shortcutIds: [], color: '#abc', mark: 'F' }

    expect(workspace.saveShortcut(shortcut)).toBe(true)
    expect(workspace.saveFolder(folder)).toBe(true)
    workspace.updatePreferences({ dockItemIds: [shortcut.id, folder.id] })
    workspace.removeShortcut(shortcut.id)
    expect(workspace.preferences.value.dockItemIds).toEqual([folder.id])
    workspace.removeFolder(folder.id)
    expect(workspace.preferences.value.dockItemIds).toEqual([])
  })

  it('cleans Dock references when shortcuts disappear in another tab', () => {
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([
      { id: 'external-link', title: 'Link', url: 'https://example.com/', color: '#abc', mark: 'L' },
    ]))
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ dockItemIds: ['external-link'] }))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    window.dispatchEvent(new StorageEvent('storage', {
      key: 'inftab.shortcuts.v1',
      oldValue: localStorage.getItem('inftab.shortcuts.v1'),
      newValue: '[]',
    }))

    expect(workspace.shortcuts.value).toEqual([])
    expect(workspace.preferences.value.dockItemIds).toEqual([])
  })

  it('repairs folder membership and keeps backups valid when shortcuts disappear in another tab', () => {
    localStorage.setItem('inftab.shortcuts.v1', JSON.stringify([
      { id: 'external-link', title: 'Link', url: 'https://example.com/', color: '#abc', mark: 'L' },
    ]))
    localStorage.setItem('inftab.folders.v1', JSON.stringify([
      { id: 'external-folder', title: 'Folder', shortcutIds: ['external-link'], color: '#abc', mark: 'F' },
    ]))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    window.dispatchEvent(new StorageEvent('storage', {
      key: 'inftab.shortcuts.v1',
      oldValue: localStorage.getItem('inftab.shortcuts.v1'),
      newValue: '[]',
    }))

    expect(workspace.shortcuts.value).toEqual([])
    expect(workspace.folders.value[0]?.shortcutIds).toEqual([])
    expect(() => parseWorkspaceBackup(workspace.createBackup())).not.toThrow()
  })
})

describe('useLocalWorkspace custom search engines', () => {
  it('keeps a pending custom engine selection when its record arrives in time', async () => {
    vi.useFakeTimers()
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const engine = { id: 'arrives-later', name: 'Later', template: 'https://example.com/?q={query}' }
    const key = 'inftab.custom-search-engines.v1'

    workspace.preferences.value.engine = ('custom:' + engine.id) as `custom:${string}`
    localStorage.setItem(key, JSON.stringify([engine]))
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue: '[]', newValue: JSON.stringify([engine]) }))
    await vi.waitFor(() => expect(workspace.customSearchEngines.value).toContainEqual(engine))
    await vi.advanceTimersByTimeAsync(500)

    expect(workspace.preferences.value.engine).toBe('custom:' + engine.id)
  })

  it('repairs a custom engine reference that remains missing after a preference update', async () => {
    vi.useFakeTimers()
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    workspace.preferences.value.engine = 'custom:missing'
    await vi.advanceTimersByTimeAsync(500)

    expect(workspace.preferences.value.engine).toBe('baidu')
  })

  it('keeps a pending active note when its note-list event arrives later', async () => {
    const existingNote = { id: 'existing-note', title: 'Existing', body: '', updatedAt: 1 }
    const incomingNote = { id: 'incoming-note', title: 'Incoming', body: '', updatedAt: 2 }
    localStorage.setItem('inftab.notes.v1', JSON.stringify([existingNote]))
    localStorage.setItem('inftab.active-note.v1', JSON.stringify(existingNote.id))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const activeBefore = JSON.stringify(existingNote.id)
    const activeAfter = JSON.stringify(incomingNote.id)
    const notesBefore = JSON.stringify([existingNote])
    const intermediateNotes = JSON.stringify([existingNote, { id: 'unrelated-note', title: 'Other', body: '', updatedAt: 3 }])
    const notesAfter = JSON.stringify([existingNote, { id: 'unrelated-note', title: 'Other', body: '', updatedAt: 3 }, incomingNote])

    localStorage.setItem('inftab.active-note.v1', activeAfter)
    window.dispatchEvent(new StorageEvent('storage', { key: 'inftab.active-note.v1', oldValue: activeBefore, newValue: activeAfter }))
    await vi.waitFor(() => expect(workspace.activeNoteId.value).toBe(incomingNote.id))

    localStorage.setItem('inftab.notes.v1', intermediateNotes)
    window.dispatchEvent(new StorageEvent('storage', { key: 'inftab.notes.v1', oldValue: notesBefore, newValue: intermediateNotes }))
    await vi.waitFor(() => expect(workspace.notes.value.map((note) => note.id)).toContain('unrelated-note'))
    expect(workspace.activeNoteId.value).toBe(incomingNote.id)

    localStorage.setItem('inftab.notes.v1', notesAfter)
    window.dispatchEvent(new StorageEvent('storage', { key: 'inftab.notes.v1', oldValue: intermediateNotes, newValue: notesAfter }))
    await vi.waitFor(() => expect(workspace.notes.value.map((note) => note.id)).toContain(incomingNote.id))
    expect(workspace.activeNoteId.value).toBe(incomingNote.id)
  })

  it('repairs an active note id that does not arrive in the note list', async () => {
    vi.useFakeTimers()
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    workspace.activeNoteId.value = 'never-arrives'
    expect(workspace.activeNoteId.value).toBe('never-arrives')
    await vi.advanceTimersByTimeAsync(500)

    expect(workspace.activeNoteId.value).toBe('')
  })

  it('moves selection to a surviving note when another tab deletes the active note', () => {
    const notes = [
      { id: 'note-first', title: 'First', body: '', updatedAt: 1 },
      { id: 'note-active', title: 'Active', body: '', updatedAt: 2 },
    ]
    localStorage.setItem('inftab.notes.v1', JSON.stringify(notes))
    localStorage.setItem('inftab.active-note.v1', JSON.stringify('note-active'))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    window.dispatchEvent(new StorageEvent('storage', {
      key: 'inftab.notes.v1',
      oldValue: JSON.stringify(notes),
      newValue: JSON.stringify([notes[0]]),
    }))

    expect(workspace.notes.value).toEqual([notes[0]])
    expect(workspace.activeNoteId.value).toBe('note-first')
    expect(workspace.createBackup().activeNoteId).toBe('note-first')
  })

  it('adds and selects a validated engine, then falls back when it is removed', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    workspace.addCustomSearchEngine('Wiki', 'https://example.com/?q={query}')
    expect(workspace.customSearchEngines.value).toHaveLength(1)
    const engine = workspace.customSearchEngines.value[0]!
    expect(workspace.preferences.value.engine).toBe('custom:' + engine.id)
    expect(engine.template).toBe('https://example.com/?q={query}')

    workspace.removeCustomSearchEngine(engine.id)
    expect(workspace.customSearchEngines.value).toEqual([])
    expect(workspace.preferences.value.engine).toBe('baidu')
  })

  it('includes custom engines in backups and merges or replaces them with preferences', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    workspace.addCustomSearchEngine('Existing', 'https://existing.example/?q={query}')
    const existing = workspace.customSearchEngines.value[0]!
    const backup = workspace.createBackup()
    backup.customSearchEngines = [
      { id: 'imported', name: 'Imported', template: 'https://imported.example/?q={query}' },
    ]
    backup.preferences.engine = 'custom:imported'

    await workspace.restoreBackup(backup, 'merge')
    expect(workspace.customSearchEngines.value.map((engine) => engine.id)).toEqual([existing.id, 'imported'])
    expect(workspace.preferences.value.engine).toBe('custom:imported')

    await workspace.restoreBackup(backup, 'replace')
    expect(workspace.customSearchEngines.value.map((engine) => engine.id)).toEqual(['imported'])
    expect(workspace.preferences.value.engine).toBe('custom:imported')
  })

  it.each(['merge', 'replace'] as const)('preserves imported Dock entries and folder membership during %s restore', async (mode) => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const backup = workspace.createBackup()
    backup.shortcuts = [{ id: 'restored-shortcut', title: 'Restored', url: 'https://restored.example/', color: '#abc', mark: 'R' }]
    backup.folders = [{ id: 'restored-folder', title: 'Restored folder', shortcutIds: ['restored-shortcut'], color: '#369', mark: 'F' }]
    backup.launcherOrder = ['restored-folder', 'restored-shortcut']
    backup.preferences.dockItemIds = ['restored-shortcut', 'restored-folder']

    expect(await workspace.restoreBackup(backup, mode)).toBeUndefined()

    expect(workspace.preferences.value.dockItemIds).toEqual(['restored-shortcut', 'restored-folder'])
    expect(workspace.folders.value[0]?.shortcutIds).toEqual(['restored-shortcut'])
    expect(() => parseWorkspaceBackup(workspace.createBackup())).not.toThrow()
  })

  it('repairs a stored preference that points to a missing custom engine', () => {
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ engine: 'custom:missing' }))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    expect(workspace.preferences.value.engine).toBe('baidu')
  })

  it('repairs the selected engine when another tab removes it', () => {
    const engine = { id: 'wiki', name: 'Wiki', template: 'https://example.com/?q={query}' }
    localStorage.setItem('inftab.custom-search-engines.v1', JSON.stringify([engine]))
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({ engine: 'custom:wiki' }))
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!

    window.dispatchEvent(new StorageEvent('storage', {
      key: 'inftab.custom-search-engines.v1',
      oldValue: localStorage.getItem('inftab.custom-search-engines.v1'),
      newValue: '[]',
    }))

    expect(workspace.customSearchEngines.value).toEqual([])
    expect(workspace.preferences.value.engine).toBe('baidu')
  })

  it('keeps todo and note mutations valid for a version-one backup', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    workspace.addTodo('   ')
    expect(workspace.todos.value).toEqual([])
    workspace.addTodo('  Review release  ')
    const todoId = workspace.todos.value[0]!.id
    workspace.updateTodo(todoId, ' x '.repeat(200))
    expect(workspace.todos.value[0]?.title).toHaveLength(500)

    workspace.todos.value = Array.from({ length: 500 }, (_, index) => ({ id: 'todo-' + index, title: 'Task ' + index, done: false }))
    workspace.addTodo('Overflow')
    expect(workspace.todos.value).toHaveLength(500)

    workspace.notes.value = Array.from({ length: 500 }, (_, index) => ({ id: 'note-' + index, title: 'Note ' + index, body: '', updatedAt: 1 }))
    workspace.activeNoteId.value = 'note-0'
    workspace.addNote()
    expect(workspace.notes.value).toHaveLength(500)
    workspace.updateNote('note-0', 'title', 'T'.repeat(600))
    workspace.updateNote('note-0', 'body', `${'B'.repeat(499_999)}😀tail`)
    expect(workspace.notes.value[0]?.title).toHaveLength(500)
    expect(workspace.notes.value[0]?.body).toBe('B'.repeat(499_999))
    expect(() => parseWorkspaceBackup(workspace.createBackup())).not.toThrow()
  })

  it('enforces shortcut and folder backup limits at the workspace boundary', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    workspace.shortcuts.value = Array.from({ length: 500 }, (_, index) => ({
      id: `shortcut-${index}`, title: `Shortcut ${index}`, url: `https://example-${index}.com/`, color: '#abc', mark: 'S',
    }))
    expect(workspace.saveShortcut({ id: 'shortcut-overflow', title: 'Overflow', url: 'https://overflow.example/', color: '#abc', mark: 'O' })).toBe(false)
    expect(workspace.shortcuts.value).toHaveLength(500)

    workspace.folders.value = Array.from({ length: 500 }, (_, index) => ({
      id: `folder-${index}`, title: `Folder ${index}`, shortcutIds: [], color: '#abc', mark: 'F',
    }))
    expect(workspace.saveFolder({ id: 'folder-overflow', title: 'Overflow', shortcutIds: [], color: '#abc', mark: 'O' })).toBe(false)
    expect(workspace.folders.value).toHaveLength(500)

    const originalFolder = workspace.folders.value[0]!
    expect(workspace.saveFolder({ ...originalFolder, color: 'invalid' })).toBe(false)
    expect(workspace.folders.value[0]).toEqual(originalFolder)
  })

  it('rejects a merge that exceeds a section limit without applying partial changes', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    workspace.shortcuts.value = Array.from({ length: 500 }, (_, index) => ({
      id: `shortcut-${index}`, title: `Shortcut ${index}`, url: `https://example-${index}.com/`, color: '#abc', mark: 'S',
    }))
    workspace.habits.value = Array.from({ length: 100 }, (_, index) => ({
      id: `habit-${index}`, title: `Habit ${index}`, completedDates: [],
    }))
    const incoming = workspace.createBackup()
    incoming.shortcuts = [{ id: 'imported', title: 'Imported', url: 'https://imported.example/', color: '#abc', mark: 'I' }]
    incoming.habits = [{ id: 'imported-habit', title: 'Imported habit', completedDates: [] }]
    incoming.preferences.showClock = !workspace.preferences.value.showClock

    const result = await workspace.restoreBackup(incoming, 'merge')

    expect(result).toContain('快捷入口、习惯将超过数量上限')
    expect(workspace.shortcuts.value).toHaveLength(500)
    expect(workspace.habits.value).toHaveLength(100)
    expect(workspace.preferences.value.showClock).not.toBe(incoming.preferences.showClock)
  })

  it('rejects cross-type launcher ID conflicts without dropping existing folders', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const existingFolder = { id: 'shared-launcher-id', title: 'Existing folder', shortcutIds: [], color: '#abc', mark: 'F' }
    expect(workspace.saveFolder(existingFolder)).toBe(true)

    const incoming = workspace.createBackup()
    incoming.folders = []
    incoming.shortcuts = [{ id: existingFolder.id, title: 'Imported shortcut', url: 'https://imported.example/', color: '#abc', mark: 'I' }]
    incoming.launcherOrder = [existingFolder.id]
    const validatedIncoming = parseWorkspaceBackup(incoming)

    const result = await workspace.restoreBackup(validatedIncoming, 'merge')

    expect(result).toContain('相同的入口 ID')
    expect(workspace.folders.value).toEqual([existingFolder])
    expect(workspace.shortcuts.value.some((item) => item.id === existingFolder.id)).toBe(false)
  })

  it('rejects incoming folders that reuse existing shortcut IDs', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const existingShortcut = { id: 'shared-launcher-id', title: 'Existing shortcut', url: 'https://existing.example/', color: '#abc', mark: 'S' }
    expect(workspace.saveShortcut(existingShortcut)).toBe(true)

    const incoming = workspace.createBackup()
    incoming.shortcuts = incoming.shortcuts.filter((item) => item.id !== existingShortcut.id)
    incoming.folders = [{ id: existingShortcut.id, title: 'Imported folder', shortcutIds: [], color: '#369', mark: 'F' }]
    incoming.launcherOrder = [existingShortcut.id]
    const validatedIncoming = parseWorkspaceBackup(incoming)

    const result = await workspace.restoreBackup(validatedIncoming, 'merge')

    expect(result).toContain('相同的入口 ID')
    expect(workspace.shortcuts.value).toContainEqual(existingShortcut)
    expect(workspace.folders.value.some((item) => item.id === existingShortcut.id)).toBe(false)
  })
})


describe('shortcut workspace moves and folders', () => {
  it('detaches a moved shortcut from its old folder while preserving the folder and its other members', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const targetId = workspace.createHomeWorkspace('目标工作区')!
    const moving = { id: 'moving', title: 'Moving', url: 'https://moving.example/', color: '#abc', mark: 'M' }
    const staying = { id: 'staying', title: 'Staying', url: 'https://staying.example/', color: '#abc', mark: 'S' }
    workspace.saveShortcut(moving, 'default')
    workspace.saveShortcut(staying, 'default')
    const folder = { id: 'source-folder', title: '原文件夹', shortcutIds: [moving.id, staying.id], color: '#369', mark: 'F' }
    workspace.saveFolder(folder, 'default')
    const order = [...workspace.launcherOrder.value]

    expect(workspace.saveShortcut(moving, targetId)).toBe(true)
    expect(workspace.folders.value).toEqual([{ ...folder, shortcutIds: [staying.id] }])
    expect(workspace.shortcuts.value).toContainEqual(moving)
    expect(workspace.shortcuts.value).toContainEqual(staying)
    expect(workspace.homeWorkspaces.value.filter((item) => item.itemIds.includes(moving.id)).map((item) => item.id)).toEqual([targetId])
    expect(workspace.homeWorkspaces.value[0]!.itemIds).toEqual(expect.arrayContaining([folder.id, staying.id]))
    expect(workspace.launcherOrder.value.filter((id) => id !== moving.id)).toEqual(order)
    expect(workspace.launcherOrder.value).toContain(moving.id)

    const backup = parseWorkspaceBackup(workspace.createBackup())
    expect(await workspace.restoreBackup(backup, 'replace')).toBeUndefined()
    expect(workspace.folders.value.find((item) => item.id === folder.id)?.shortcutIds).toEqual([staying.id])
    expect(workspace.homeWorkspaces.value.find((item) => item.id === targetId)?.itemIds).toContain(moving.id)
  })

  it('keeps a folder membership when editing a shortcut within the same workspace', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const shortcut = { id: 'kept', title: 'Original', url: 'https://kept.example/', color: '#abc', mark: 'K' }
    workspace.saveShortcut(shortcut)
    const folder = { id: 'keep-folder', title: '收纳', shortcutIds: [shortcut.id], color: '#369', mark: 'F' }
    workspace.saveFolder(folder)

    expect(workspace.saveShortcut({ ...shortcut, title: 'Renamed' })).toBe(true)
    expect(workspace.folders.value).toEqual([folder])
    expect(workspace.shortcuts.value.find((item) => item.id === shortcut.id)?.title).toBe('Renamed')
  })

  it('does not detach or move anything when the destination or shortcut is invalid', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const targetId = workspace.createHomeWorkspace('目标')!
    const shortcut = { id: 'unchanged', title: 'Original', url: 'https://unchanged.example/', color: '#abc', mark: 'U' }
    workspace.saveShortcut(shortcut, 'default')
    const folder = { id: 'unchanged-folder', title: '收纳', shortcutIds: [shortcut.id], color: '#369', mark: 'F' }
    workspace.saveFolder(folder, 'default')
    const originalWorkspaces = JSON.parse(JSON.stringify(workspace.homeWorkspaces.value))

    expect(workspace.saveShortcut(shortcut, 'missing-workspace')).toBe(false)
    expect(workspace.saveShortcut({ ...shortcut, url: 'javascript:alert(1)' }, targetId)).toBe(false)
    expect(workspace.folders.value).toEqual([folder])
    expect(workspace.homeWorkspaces.value).toEqual(originalWorkspaces)
    expect(workspace.shortcuts.value.find((item) => item.id === shortcut.id)).toEqual(shortcut)
  })
})


describe('workspace domain boundaries', () => {
  it('treats dropping an item on itself as a no-op', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const before = [...workspace.launcherOrder.value]
    workspace.reorderLauncherItems(before[0]!, before[0]!, before)
    expect(workspace.launcherOrder.value).toEqual(before)
  })

  it('exports a detached snapshot without sharing mutable references', () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    workspace.addTodo('Original task')
    const snapshot = workspace.createBackup()
    snapshot.todos[0]!.title = 'Edited export'
    snapshot.preferences.columns = 2
    snapshot.homeWorkspaces![0]!.itemIds.length = 0
    expect(workspace.todos.value[0]?.title).toBe('Original task')
    expect(workspace.homeWorkspaces.value[0]?.itemIds.length).toBeGreaterThan(0)
    expect(workspace.createBackup().preferences).toEqual(workspace.preferences.value)
  })

  it('uses the legacy weather city only when the v1 key is absent', () => {
    localStorage.setItem('inftab.weather-city', '北京')
    scope = effectScope()
    expect(scope.run(() => useLocalWorkspace())!.weatherCity.value).toBe('北京')
    scope.stop()
    localStorage.setItem('inftab.weather-city.v1', JSON.stringify('广州'))
    scope = effectScope()
    expect(scope.run(() => useLocalWorkspace())!.weatherCity.value).toBe('广州')
  })
})


it('persists independent workspace layouts, round-trips backups and resets to global', async () => {
  scope = effectScope()
  const workspace = scope.run(() => useLocalWorkspace())!
  const id = workspace.createHomeWorkspace('Independent grid')!
  const original = workspace.preferences.value.columns
  expect(workspace.saveWorkspaceLayout(id, { columns: 3, rows: 2, showNames: false })).toBe(true)
  expect(workspace.preferences.value.columns).toBe(original)
  expect(workspace.homeWorkspaces.value.find(item => item.id === id)?.layout).toEqual({ columns: 3, rows: 2, showNames: false })
  const backup = parseWorkspaceBackup(workspace.createBackup())
  expect(workspace.saveWorkspaceLayout(id)).toBe(true)
  expect(workspace.homeWorkspaces.value.find(item => item.id === id)?.layout).toBeUndefined()
  expect(await workspace.restoreBackup(backup, 'replace')).toBeUndefined()
  expect(workspace.homeWorkspaces.value.find(item => item.id === id)?.layout).toEqual({ columns: 3, rows: 2, showNames: false })
  const legacy = workspace.createBackup()
  legacy.homeWorkspaces = legacy.homeWorkspaces?.map(({ layout, ...item }) => item)
  expect(await workspace.restoreBackup(legacy, 'merge')).toBeUndefined()
  expect(workspace.homeWorkspaces.value.find(item => item.id === id)?.layout?.columns).toBe(3)
  expect(workspace.saveWorkspaceLayout('missing', { columns: 4 })).toBe(false)
})


it.each(['merge', 'replace'] as const)('imports pre-clock v1 layouts and round-trips the independent clock via %s', async mode => {
  scope = effectScope()
  const workspace = scope.run(() => useLocalWorkspace())!
  const legacy = workspace.createBackup()
  legacy.preferences.homeWidgetIds = ['notes-summary']
  legacy.preferences.homeWidgetSizes['notes-summary'] = 'wide'
  Reflect.deleteProperty(legacy.preferences.homeWidgetSizes, 'clock-summary')
  const parsed = parseWorkspaceBackup(legacy)
  expect(await workspace.restoreBackup(parsed, mode)).toBeUndefined()
  expect(workspace.preferences.value).toMatchObject({
    showClock: true,
    homeWidgetIds: ['notes-summary'],
    homeWidgetSizes: { 'clock-summary': 'standard', 'notes-summary': 'wide' },
  })

  workspace.updatePreferences({ showClock: false })
  const draft = createLayoutDraft(workspace.homeWorkspaces.value[0]!, workspace.preferences.value)
  draft.widgetIds.unshift('clock-summary')
  draft.widgetSizes['clock-summary'] = 'full'
  expect(await workspace.saveHomeLayout(draft)).toBeUndefined()
  const saved = workspace.createBackup()
  expect(saved).toMatchObject({ format: 'inftab-workspace', version: 1 })
  workspace.resetPreferences()
  expect(await workspace.restoreBackup(parseWorkspaceBackup(JSON.parse(JSON.stringify(saved))), mode)).toBeUndefined()
  expect(workspace.createBackup().preferences).toMatchObject({
    showClock: false,
    homeWidgetIds: ['clock-summary', 'notes-summary'],
    homeWidgetSizes: { 'clock-summary': 'full', 'notes-summary': 'wide' },
  })
})

it('merges a pending clock addition with menu and widget changes from another tab', async () => {
  vi.useFakeTimers()
  const key = 'inftab.preferences.v1'
  const oldValue = JSON.stringify({ showClock: true, homeWidgetIds: ['notes-summary'] })
  localStorage.setItem(key, oldValue)
  scope = effectScope()
  const workspace = scope.run(() => useLocalWorkspace())!
  workspace.updatePreferences({
    homeWidgetIds: ['clock-summary', 'notes-summary'],
    homeWidgetSizes: { ...workspace.preferences.value.homeWidgetSizes, 'clock-summary': 'wide' },
  })
  const newValue = JSON.stringify({
    showClock: false, homeWidgetIds: ['notes-summary', 'todo-summary'], homeWidgetSizes: { 'notes-summary': 'full' },
  })
  localStorage.setItem(key, newValue)
  window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue }))
  await vi.waitFor(() => expect(workspace.preferences.value.showClock).toBe(false))
  await vi.advanceTimersByTimeAsync(180)
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
    showClock: false, homeWidgetIds: ['clock-summary', 'notes-summary', 'todo-summary'],
    homeWidgetSizes: { 'clock-summary': 'wide', 'notes-summary': 'full' },
  })
})

it('rejects stale layout drafts and does not turn inherited fields into overrides when only widgets change', async () => {
  scope = effectScope()
  const workspace = scope.run(() => useLocalWorkspace())!
  const id = workspace.createHomeWorkspace('Draft workspace')!
  workspace.saveWorkspaceLayout(id, { columns: 4 })
  const current = () => workspace.homeWorkspaces.value.find(item => item.id === id)!
  const draft = createLayoutDraft(current(), workspace.preferences.value)
  draft.widgetIds = ['todo-summary']
  expect(await workspace.saveHomeLayout(draft)).toBeUndefined()
  expect(current().layout).toEqual({ columns: 4 })
  expect(workspace.preferences.value.homeWidgetIds).toEqual(['todo-summary'])
  const stale = createLayoutDraft(current(), workspace.preferences.value)
  workspace.updatePreferences({ columns: 8 })
  stale.layout.columns = 2
  expect(await workspace.saveHomeLayout(stale)).toContain('发生变化')
  expect(current().layout).toEqual({ columns: 4 })
  expect(workspace.preferences.value.columns).toBe(8)
})

it('rejects malformed late backup fields without mutating any earlier section', async () => {
  scope = effectScope()
  const workspace = scope.run(() => useLocalWorkspace())!
  const before = workspace.createBackup()
  const incoming = workspace.createBackup()
  incoming.preferences.showClock = !before.preferences.showClock
  incoming.shortcuts = []
  // An untrusted programmatic caller can bypass the file parser. This field is
  // read late in merge planning, after most sections used to be assigned.
  incoming.notes = null as unknown as typeof incoming.notes
  expect(await workspace.restoreBackup(incoming, 'merge')).toMatch(/导入失败/)
  expect({ ...workspace.createBackup(), exportedAt: '' }).toEqual({ ...before, exportedAt: '' })
})

describe('desktop backup compatibility', () => {
  it('round-trips independent workspace coordinates and keeps them on legacy merge', async () => {
    scope = effectScope()
    const workspace = scope.run(() => useLocalWorkspace())!
    const id = workspace.homeWorkspaces.value[0]!.itemIds[0]!
    const desktop = { version: 1 as const, snap: false, positions: { [id]: { x: 192, y: 288 } } }
    workspace.homeWorkspaces.value = workspace.homeWorkspaces.value.map(w => ({...w,desktop}))
    const backup = parseWorkspaceBackup(workspace.createBackup())
    expect(backup.homeWorkspaces?.[0]?.desktop).toEqual(desktop)
    const legacy = {...backup,homeWorkspaces:backup.homeWorkspaces!.map(({desktop:_,...w})=>w)}
    expect(await workspace.restoreBackup(legacy,'merge')).toBeUndefined()
    expect(workspace.homeWorkspaces.value[0]?.desktop).toEqual(desktop)
    expect(await workspace.restoreBackup(legacy,'replace')).toBeUndefined()
    expect(workspace.homeWorkspaces.value[0]?.desktop).toBeUndefined()
    expect(await workspace.restoreBackup(backup,'replace')).toBeUndefined()
    expect(workspace.homeWorkspaces.value[0]?.desktop).toEqual(desktop)
  })
})
