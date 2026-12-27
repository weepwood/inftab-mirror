// @vitest-environment jsdom
import { effectScope } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useLocalWorkspace } from '../composables/useLocalWorkspace'
import { captureHistory } from '../data/backupHistory'
import { applyDesktopMutation } from './desktopOperations'
import { beginIntent, finishIntent, readIntent, readTransactionValues, transactionKeys } from './transactionIntent'
import type { DesktopMutation } from './ownership'

// Keep the actual v1 storage cells, synchronous watchers, flushes and readback.
// Only IndexedDB is substituted in jsdom.
vi.mock('../data/backupHistory', () => ({ captureHistory: vi.fn(async () => undefined) }))
vi.mock('./transactionIntent', async importOriginal => ({
  ...await importOriginal<typeof import('./transactionIntent')>(),
  readIntent: vi.fn(async () => undefined),
  beginIntent: vi.fn(async (before, after) => ({ id: 'intent', before, after, createdAt: 1 })),
  finishIntent: vi.fn(async () => undefined),
}))

let scope: ReturnType<typeof effectScope>
afterEach(() => {
  scope.stop()
  vi.clearAllMocks()
  localStorage.clear()
})

function setup(dockItemIds: string[] = []) {
  const link = (id: string) => ({ id, title: id, url: `https://${id}.example/`, color: '#123456', mark: '1' })
  const folder = (id: string, shortcutIds: string[]) => ({ id, title: id, color: '#123456', mark: 'F', shortcutIds })
  const source = ['folder', 'one', 'child', 'two', 'three']
  const [shortcuts, folders, order, spaces] = transactionKeys
  localStorage.setItem(shortcuts, JSON.stringify(['one', 'two', 'three', 'work-link'].map(link)))
  localStorage.setItem(folders, JSON.stringify([folder('folder', ['one']), {...folder('child', ['two']), parentId:'folder'}]))
  localStorage.setItem(order, JSON.stringify([...source, 'work-link']))
  localStorage.setItem(spaces, JSON.stringify([
    { id: 'default', name: '主页', itemIds: source,
      desktop: {version:1, snap:true, positions:{folder:{x:0,y:0}, three:{x:96,y:0}}} },
    { id: 'work', name: '工作', itemIds: ['work-link'],
      desktop: {version:1, snap:false, positions:{'work-link':{x:12,y:24}, notes:{x:0,y:0}}} },
  ]))
  localStorage.setItem('inftab.preferences.v1', JSON.stringify({dockItemIds}))
  scope = effectScope()
  const state = scope.run(() => useLocalWorkspace())!
  const run = (action: DesktopMutation) => applyDesktopMutation(action, {...state, workspaces: state.homeWorkspaces})
  return {state, run, spaces}
}

describe('desktop batch transactions', () => {
  it('checks the recovery point, removes only the selected parent and link, then persists undo and redo', async () => {
    const {state, run} = setup()
    const before = state.createBackup()
    expect(await run({kind:'delete',workspaceId:'default', ids:['three','folder','three']})).toBeUndefined()
    expect(captureHistory).toHaveBeenCalledWith({...before, exportedAt:expect.any(String)}, 'before-change')
    expect(captureHistory).toHaveBeenCalledBefore(vi.mocked(beginIntent))
    expect(finishIntent).toHaveBeenCalledWith('intent')
    const after = readTransactionValues()
    expect(after).toEqual(vi.mocked(beginIntent).mock.calls[0]![1])
    expect(state.shortcuts.value.map(item => item.id)).toEqual(['one','two','work-link'])
    expect(state.folders.value).toEqual([expect.objectContaining({id:'child', shortcutIds:['two']})])
    expect(state.folders.value[0]?.parentId).toBeUndefined()
    expect(state.homeWorkspaces.value[0]?.desktop?.positions).toEqual({})
    for (const id of ['folder','three']) {
      expect(state.launcherOrder.value).not.toContain(id)
      expect(state.homeWorkspaces.value[0]?.itemIds).not.toContain(id)
    }
    expect(await run({kind:'undo'})).toBeUndefined()
    expect(state.createBackup()).toEqual({...before, exportedAt:expect.any(String)})
    expect(JSON.parse(localStorage.getItem(transactionKeys[1])!)).toEqual(before.folders)
    expect(await run({kind:'redo'})).toBeUndefined()
    expect(readTransactionValues()).toEqual(after)
    expect(captureHistory).toHaveBeenCalledTimes(3)
  })

  it('moves a whole selection together, detaches previous memberships and can add them to another folder', async () => {
    const {state, run} = setup()
    expect(await run({kind:'membership',ids:['one','three'],folderId:'child'})).toBeUndefined()
    expect(state.folders.value.map(folder => folder.shortcutIds)).toEqual([[],['two','one','three']])
    expect(await run({kind:'move',ids:['one','three'],workspaceId:'work'})).toBeUndefined()
    expect(state.folders.value.map(folder => folder.shortcutIds)).toEqual([[],['two']])
    expect(state.homeWorkspaces.value[1]?.itemIds).toEqual(expect.arrayContaining(['one','three']))
    expect(state.homeWorkspaces.value[0]?.desktop?.positions.three).toBeUndefined()
    expect(await run({kind:'undo'})).toBeUndefined()
    expect(state.folders.value[1]?.shortcutIds).toEqual(['two','one','three'])
  })

  it('records Space removal, preserves default layout and pins, then reverses and reapplies the move', async () => {
    const {state, run, spaces} = setup(['work-link'])
    const before = state.createBackup()
    expect(await run({kind:'remove-space',id:'work'})).toBeUndefined()
    expect(captureHistory).toHaveBeenCalledWith(expect.objectContaining({homeWorkspaces:before.homeWorkspaces}), 'before-change')
    const [home] = JSON.parse(localStorage.getItem(spaces)!)
    expect(home.itemIds).toContain('work-link')
    expect(home.desktop).toEqual({version:1,snap:true,positions:{folder:{x:0,y:0},three:{x:96,y:0},'work-link':{x:12,y:24}}})
    expect(state.preferences.value.dockItemIds).toEqual(['work-link'])
    expect(await run({kind:'undo'})).toBeUndefined()
    expect(state.homeWorkspaces.value).toEqual(before.homeWorkspaces)
    expect(await run({kind:'redo'})).toBeUndefined()
    expect(state.homeWorkspaces.value).toEqual([home])
  })

  it.each(['one','folder'])('rejects the entire batch if %s is pinned', async id => {
    const {run} = setup([id])
    const before = readTransactionValues()
    expect(await run({kind:'delete',workspaceId:'default',ids:['one','folder','three']})).toContain('Dock')
    expect(readTransactionValues()).toEqual(before)
    expect(captureHistory).not.toHaveBeenCalled()
    expect(beginIntent).not.toHaveBeenCalled()
  })

  it('rejects the whole deletion when a selected item changed Space during confirmation', async () => {
    const {state,run} = setup()
    const selection: DesktopMutation = {kind:'delete', workspaceId:'default', ids:['one','three']}
    expect(await run({kind:'move', ids:['three'], workspaceId:'work'})).toBeUndefined()
    const before = readTransactionValues()
    expect(await run(selection)).toContain('重新选择')
    expect(readTransactionValues()).toEqual(before)
    expect(state.shortcuts.value.map(item=>item.id)).toContain('three')
    expect(captureHistory).toHaveBeenCalledTimes(1)
  })

  it('refuses a changed confirmation and an unprocessed external write before flushing', async () => {
    const {state, run, spaces} = setup()
    const expected = JSON.stringify(state.homeWorkspaces.value[1])
    state.renameHomeWorkspace('work','已更新')
    expect(await run({kind:'remove-space',id:'work',expected})).toContain('确认期间')
    localStorage.setItem(spaces,'[]')
    expect(await run({kind:'remove-space',id:'work'})).toContain('变化')
    expect(localStorage.getItem(spaces)).toBe('[]')
    expect(beginIntent).not.toHaveBeenCalled()
    expect(captureHistory).not.toHaveBeenCalled()
  })

  it('does not commit if the recovery point fails or memory changes during capture', async () => {
    const {state, run} = setup()
    const before = readTransactionValues()
    vi.mocked(captureHistory).mockRejectedValueOnce(new Error('恢复点写入失败'))
    expect(await run({kind:'remove-space',id:'work'})).toContain('恢复点写入失败')
    vi.mocked(captureHistory).mockImplementationOnce(async () => { state.renameHomeWorkspace('work','其他编辑') })
    expect(await run({kind:'remove-space',id:'work'})).toContain('备份期间')
    expect(state.homeWorkspaces.value[1]?.name).toBe('其他编辑')
    expect(readTransactionValues()).toEqual(before)
    expect(beginIntent).not.toHaveBeenCalled()
  })

  it.each([{kind:'remove-space',id:'work'}, {kind:'delete',workspaceId:'default',ids:['one','folder']}] as const)('abandons the intent on a concurrent $kind edit', async action => {
    const {state, run, spaces} = setup()
    const before = state.createBackup()
    vi.mocked(beginIntent).mockImplementationOnce(async (old, next) => {
      localStorage.setItem(spaces,'[]')
      return {id:'stale',before:old,after:next,createdAt:1}
    })
    expect(await run({...action} as DesktopMutation)).toContain('事务准备期间')
    expect(finishIntent).toHaveBeenCalledWith('stale')
    expect(state.createBackup()).toEqual({...before,exportedAt:expect.any(String)})
    expect(localStorage.getItem(spaces)).toBe('[]')
  })

  it('does not undo a newer edit made while finishing the intent', async () => {
    const {state,run} = setup()
    vi.mocked(finishIntent).mockImplementationOnce(async () => { state.renameHomeWorkspace('work','更新') })
    expect(await run({kind:'delete',workspaceId:'default',ids:['one','three']})).toBeUndefined()
    expect(await run({kind:'undo'})).toContain('不能安全')
    expect(state.homeWorkspaces.value[1]?.name).toBe('更新')
  })

  it('refuses a newly pinned shortcut even before its preference event arrives', async () => {
    const {run} = setup()
    const before = readTransactionValues()
    localStorage.setItem('inftab.preferences.v1', JSON.stringify({dockItemIds:['one']}))
    expect(await run({kind:'delete',workspaceId:'default',ids:['one','three']})).toContain('变化')
    expect(readTransactionValues()).toEqual(before)
    expect(beginIntent).not.toHaveBeenCalled()
  })

  it('rejects a selection modified while checking for an outstanding intent', async () => {
    const {state, run} = setup()
    vi.mocked(readIntent).mockImplementationOnce(async () => {
      state.renameHomeWorkspace('work','已更新')
      return undefined
    })
    expect(await run({kind:'delete',workspaceId:'default',ids:['one','folder']})).toContain('变化')
    expect(captureHistory).not.toHaveBeenCalled()
  })
})
