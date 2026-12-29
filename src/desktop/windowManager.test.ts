import { describe, expect, it } from 'vitest'
import { availablePanelIds } from '../plugins/ids'
import { activeWindow, activateWindow, closeWindow, minimizeApplication, quitApplication, windowView, emptyWindows, maxWindows, openWindow, updateWindow, reconcileWindowSpaces } from './windowManager'
describe('desktop window manager', () => {
  it('opens independent locations and reactivates without duplicating windows', () => {
    let s = openWindow(emptyWindows(), { workspaceId: 'default' })
    s = openWindow(s, { workspaceId: 'default', folderId: 'folder' })
    expect(activeWindow(s)).toBe(2)
    s = openWindow(s, { workspaceId: 'default' })
    expect(s.windows.map(w => w.id)).toEqual([2, 1])
    expect(activeWindow(s)).toBe(1)
  })
  it('minimizes, restores and closes with deterministic focus order', () => {
    let s = openWindow(emptyWindows(), { workspaceId: 'a' })
    s = openWindow(s, { workspaceId: 'b' })
    s = updateWindow(s, 2, { minimized: true })
    expect(activeWindow(s)).toBe(1)
    s = activateWindow(s, 2)
    expect(activeWindow(s)).toBe(2)
    expect(s.windows.at(-1)?.minimized).toBe(false)
    s = closeWindow(s, 2)
    expect(activeWindow(s)).toBe(1)
  })
  it('bounds window count without silently evicting user state', () => {
    let s = emptyWindows()
    for (let i = 0; i < maxWindows + 2; i++) s = openWindow(s, { workspaceId: String(i) })
    expect(s.windows).toHaveLength(maxWindows)
    expect(s.nextId).toBe(maxWindows + 1)
  })
})

it('keeps tools separate from Finder and reuses singleton tool windows across workspaces',()=>{
 let state=openWindow(emptyWindows(),{workspaceId:'a'})
 state=openWindow(state,{workspaceId:'a',panelId:'notes'})
 state=openWindow(state,{workspaceId:'b',panelId:'notes'})
 expect(state.windows).toHaveLength(2)
 expect(state.windows.at(-1)?.panelId).toBe('notes')
})

it('isolates active windows by space and rehomes removed spaces',()=>{
 let state=openWindow(emptyWindows(),{workspaceId:'a'})
 state=openWindow(state,{workspaceId:'b',panelId:'notes'})
 expect(activeWindow(state,'a')).toBe(1)
 expect(activeWindow(state,'b')).toBe(2)
 state=updateWindow(state,2,{spaceId:'a'})
 expect(activeWindow(state,'b')).toBeUndefined()
 expect(activeWindow(state,'a')).toBe(2)
 expect(reconcileWindowSpaces(state,['b'],'b').windows.every(w=>w.spaceId==='b')).toBe(true)
})

it.each(availablePanelIds)('restores and closes the same %s instance across Spaces', panelId => {
  const opened = openWindow(emptyWindows(), { panelId, workspaceId: 'home' })
  const minimized = updateWindow(opened, 1, { minimized: true, maximized: true })
  const restored = openWindow(minimized, { panelId, workspaceId: 'work' })
  expect(restored.windows).toHaveLength(1)
  expect(restored.windows[0]).toMatchObject({ id: 1, panelId, spaceId: 'home', minimized: false, maximized: true })
  expect(closeWindow(restored, 1).windows).toEqual([])
})

describe('shared application view', () => {
  const spaces = [{ id: 'a', name: '主页', itemIds: [] }, { id: 'b', name: '工作', itemIds: [] }]

  it('minimizes only one application across Spaces without reordering or losing window state', () => {
    let state = openWindow(emptyWindows(), { workspaceId: 'a' })
    state = openWindow(state, { workspaceId: 'a', panelId: 'notes' })
    state = openWindow(state, { workspaceId: 'b', folderId: 'work' })
    state = openWindow(state, { workspaceId: 'a', folderId: 'inbox' })
    state = updateWindow(state, 4, { maximized: true, browseWorkspaceId: 'b' })
    const minimized = minimizeApplication(state, 'finder')
    expect(minimized.windows.map(w => w.id)).toEqual([1,2,3,4])
    expect(minimized.windows.map(w => w.minimized)).toEqual([true,false,true,true])
    expect(minimized.windows[1]).toBe(state.windows[1])
    expect(activeWindow(minimized,'a')).toBe(2)
    expect(activeWindow(minimized,'b')).toBeUndefined()
    expect(minimizeApplication(minimized,'finder')).toEqual(minimized)
    expect(activateWindow(minimized,4).windows.at(-1)).toEqual(state.windows[3])
    expect(minimizeApplication(state,'notes').windows.map(w => w.minimized)).toEqual([false,true,false,false])
    expect(state.windows.every(w => !w.minimized)).toBe(true)
  })

  it('groups Finder by application, keeping its location, Space and activation order distinct', () => {
    let state = openWindow(emptyWindows(), { workspaceId: 'a', folderId: 'inbox' })
    state = updateWindow(state, 1, { title: '收件箱', spaceId: 'b', minimized: true })
    state = openWindow(state, { workspaceId: 'a', panelId: 'notes' })
    state = openWindow(state, { workspaceId: 'b' })
    const home = windowView(state, 'a', spaces)
    expect(home).toMatchObject({ active: 2, name: '笔记' })
    expect(home.forApp('finder').map(w => w.id)).toEqual([1, 3])
    expect(home.forApp('finder')[0]).toMatchObject({ title: '收件箱', space: '工作', minimized: true, current: false })
    expect(home.forApp('notes')[0]?.current).toBe(true)
    expect(windowView(state, 'b', spaces)).toMatchObject({ active: 3, name: 'Finder' })
    expect(windowView(updateWindow(state, 3, { minimized: true }), 'b', spaces).name).toBeUndefined()

    const after = quitApplication(state, 'finder')
    expect(after.windows.map(w => w.id)).toEqual([2])
    expect(after.nextId).toBe(state.nextId)
    expect(quitApplication(state, 'notes').windows.map(w => w.id)).toEqual([1, 3])
    expect(state.windows).toHaveLength(3)
  })
})
