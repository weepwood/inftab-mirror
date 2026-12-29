import {describe,it,expect,vi} from 'vitest'
import {readWindowSession,saveWindowSession,sanitizeWindowSession} from './windowSession'
import {hideApplication} from './windowManager'
const spaces=[{id:'default',name:'主页',itemIds:[]},{id:'work',name:'工作',itemIds:['folder']}]
describe('desktop session restoration',()=>{
 it('round-trips only the existing v1 fields and ignores injected app visibility', () => {
  const windows = [
   { workspaceId:'work', spaceId:'default', folderId:'folder', minimized:true, maximized:false, browseWorkspaceId:'work', browseFolderId:'folder' },
   { workspaceId:'default', spaceId:'work', panelId:'notes', minimized:false, maximized:true },
  ]
  const original = sanitizeWindowSession({ windows }, spaces, ['folder'])
  const setItem = vi.fn()
  vi.stubGlobal('sessionStorage', { setItem, getItem: () => setItem.mock.calls[0]![1] })
  try {
   saveWindowSession(hideApplication(hideApplication(original, 'finder'), 'notes'))
   expect(setItem).toHaveBeenCalledExactlyOnceWith('inftab.window-session.v1', JSON.stringify({ windows }))
   expect(readWindowSession(spaces, ['folder'])).toEqual(original)
   expect(sanitizeWindowSession({ hidden:['finder'], windows:windows.map(w => ({ ...w, hidden:true })) }, spaces, ['folder'])).toEqual(original)
  } finally { vi.unstubAllGlobals() }
 })
 it('keeps only supported tool windows and valid folder references',()=>{
  const result=sanitizeWindowSession({windows:[{panelId:'unknown'},{panelId:'todos',workspaceId:'gone',spaceId:'work',minimized:true},{panelId:'todos'},{workspaceId:'work',folderId:'folder',spaceId:'gone',maximized:true},{workspaceId:'gone',folderId:'missing'}]},spaces,['folder'])
  expect(result.windows).toHaveLength(3)
  expect(result.windows[0]).toMatchObject({panelId:'todos',workspaceId:'default',spaceId:'work',minimized:true})
  expect(result.windows[1]).toMatchObject({folderId:'folder',spaceId:'default',maximized:true})
  expect(result.windows[2]?.folderId).toBeUndefined()
  expect(new Set(result.windows.map(w=>w.id)).size).toBe(3)
 })
 it('restores each system tool once with no injected title, target or permission state', () => {
  const panels = ['settings', 'bookmarks', 'history']
  const windows = [...panels, ...panels].map(panelId => ({
    panelId, title: 'ignored', permissionGranted: true, targetId: 'stale', minimized: true, maximized: true, spaceId: 'work',
  }))
  const restored = sanitizeWindowSession({ windows }, spaces, []).windows
  expect(restored.map(w => w.panelId)).toEqual(panels)
  expect(restored.map(w => w.title)).toEqual(['系统设置', '浏览器书签', '浏览历史'])
  for (const w of restored) {
    expect(w).toMatchObject({ minimized: true, maximized: true, spaceId: 'work' })
    expect(w).not.toHaveProperty('permissionGranted')
    expect(w.targetId).toBeUndefined()
  }
 })
 it('ignores corrupted and excessive records',()=>{
  expect(sanitizeWindowSession(null,spaces,[]).windows).toEqual([])
  expect(sanitizeWindowSession({windows:Array.from({length:100},()=>null)},spaces,[]).windows).toEqual([])
 })
})
