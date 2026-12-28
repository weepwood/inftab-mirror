import { folderParents, folderDescendants, planFolderParent } from '../data/folderTree'
import { defaultHomeWorkspaceId, type HomeWorkspace } from '../data/homeWorkspaces'
import { freshLayout } from './layout'
import { launcherItems } from '../data/defaults'
import type { ShortcutFolder } from '../types'

type State = { workspaces: HomeWorkspace[]; folders: ShortcutFolder[]; shortcutIds: readonly string[] }
type MovePlan = Pick<State, 'workspaces' | 'folders'>

function getOwners(workspaces: HomeWorkspace[]) {
  const owners = new Map<string, string>()
  for (const workspace of workspaces) for (const id of workspace.itemIds) owners.set(id, workspace.id)
  return owners
}

/** Preflight the entire selection before mutating persisted state. */
export function planWorkspaceMove(state: State, ids: readonly string[], targetId: string): MovePlan | undefined {
  if (!ids.length || !state.workspaces.some(w => w.id === targetId)) return
  const owners = getOwners(state.workspaces)
  const shortcuts = new Set(state.shortcutIds)
  const byFolder = new Map(state.folders.map(folder => [folder.id, folder]))
  const moved = new Set<string>()
  const expanded=new Set(ids)
  for(const id of ids){
    const source=state.workspaces.find(w=>w.id===owners.get(id))
    for(const child of folderDescendants(id,folderParents(state.folders,source)))expanded.add(child)
  }
  for (const id of expanded) {
    const owner = owners.get(id)
    if (!owner) return
    const folder = byFolder.get(id)
    if (folder) {
      // A stale or already inconsistent folder must not steal another workspace's link.
      if (folder.shortcutIds.some(member => !shortcuts.has(member) || owners.get(member) !== owner)) return
      for (const member of folder.shortcutIds) moved.add(member)
    } else if (!shortcuts.has(id)) return
    moved.add(id)
  }
  const workspaces = state.workspaces.map(workspace => {
    const itemIds = workspace.id === targetId
      ? [...new Set([...workspace.itemIds, ...moved])]
      : workspace.itemIds.filter(id => !moved.has(id))
    const desktop = workspace.desktop && { ...workspace.desktop, positions: Object.fromEntries(Object.entries(workspace.desktop.positions).filter(([id]) => itemIds.includes(id))) }
    return { ...workspace, itemIds, ...(desktop ? { desktop } : {}) }
  })
  const folders = state.folders.map(folder => {
    if(moved.has(folder.id)){
      if(folder.parentId&&!moved.has(folder.parentId)&&owners.get(folder.parentId)!==targetId){const {parentId:_,...rest}=folder;return rest}
      return folder
    }
    if (owners.get(folder.id) === targetId) return folder
    const shortcutIds = folder.shortcutIds.filter(id => !moved.has(id))
    return shortcutIds.length === folder.shortcutIds.length ? folder : { ...folder, shortcutIds }
  })
  return { workspaces, folders }
}

/** Remove a non-default Space while preserving all of its user-owned items. */
export function planWorkspaceRemoval(state: State, id: string, builtInIds: readonly string[] = launcherItems.map(item => item.id)): MovePlan | undefined {
  if (id === defaultHomeWorkspaceId) return
  const removed = state.workspaces.find(workspace => workspace.id === id)
  const target = state.workspaces.find(workspace => workspace.id === defaultHomeWorkspaceId)
  if (!removed || !target) return
  const builtIns = new Set(builtInIds)
  const validItems = new Set([...state.shortcutIds, ...state.folders.map(folder => folder.id)])
  if (removed.itemIds.some(itemId => !builtIns.has(itemId) && !validItems.has(itemId))) return
  if (removed.itemIds.some(itemId => !builtIns.has(itemId) && state.workspaces.some(workspace => workspace.id !== id && workspace.itemIds.includes(itemId)))) return
  const moved = removed.itemIds.filter(itemId => !builtIns.has(itemId))
  const owned = new Set(moved)
  // Do not transfer the deleted Space's grid preference or shared app positions.
  const positions = Object.entries(removed.desktop?.positions ?? {}).filter(([key]) => owned.has(key))
  const desktop = positions.length
    ? { ...(target.desktop ?? freshLayout()), positions: { ...Object.fromEntries(positions), ...target.desktop?.positions } }
    : target.desktop
  for (const folder of state.folders) {
    const inSpace = owned.has(folder.id)
    if (folder.parentId && owned.has(folder.parentId) !== inSpace) return
    if (folder.shortcutIds.some(member => owned.has(member) !== inSpace)) return
  }
  const workspaces = state.workspaces
    .filter(workspace => workspace.id !== id)
    .map(workspace => workspace.id !== defaultHomeWorkspaceId
      ? workspace
      : {
          ...workspace,
          itemIds: [...new Set([...workspace.itemIds, ...moved])],
          ...(desktop ? { desktop } : {}),
        })
  return { workspaces, folders: state.folders }
}

export function planFolderMembership(state: State, ids: readonly string[], targetId: string | null): ShortcutFolder[] | undefined {
  if (!ids.length) return
  const owners = getOwners(state.workspaces)
  const shortcuts = new Set(state.shortcutIds)
  const selected = new Set(ids)
  const target = targetId === null ? undefined : state.folders.find(folder => folder.id === targetId)
  const targetOwner = target && owners.get(target.id)
  if (targetId !== null && (!target || !targetOwner)) return
  if (ids.some(id => !shortcuts.has(id) || !owners.has(id) || (targetOwner && owners.get(id) !== targetOwner))) return
  return state.folders.map(folder => {
    const shortcutIds = folder.id === targetId
      ? [...new Set([...folder.shortcutIds, ...ids])]
      : folder.shortcutIds.filter(id => !selected.has(id))
    return { ...folder, shortcutIds }
  })
}

export interface FinderClipboard { mode:'cut'|'copy'; ids:string[]; workspaceId:string; folderId:string|null }
export type DesktopMutation = {kind:'recover';id:string;direction:'rollback'|'complete'|'keep'}|{kind:'reparent';ids:string[];workspaceId:string;folderId:string|null}|{kind:'undo'|'redo'}|{kind:'move';ids:string[];workspaceId:string}|{kind:'membership';ids:string[];folderId:string|null}|{kind:'delete';ids:string[];workspaceId:string}|{kind:'remove-space';id:string;expected?:string}|{kind:'paste';clipboard:FinderClipboard;workspaceId:string;folderId:string|null}
export function planPaste(state:State,clipboard:FinderClipboard,workspaceId:string,folderId:string|null,copyIds:string[]=[]):MovePlan|undefined {
 const ids=[...new Set(clipboard.ids)]
 const owners=getOwners(state.workspaces)
 const source=state.workspaces.find(w=>w.id===clipboard.workspaceId)
 const target=state.workspaces.find(w=>w.id===workspaceId)
 if(!source||!target||!ids.length||ids.length!==clipboard.ids.length)return
 if(ids.some(id=>!state.shortcutIds.includes(id)||owners.get(id)!==source.id||((state.folders.find(f=>f.shortcutIds.includes(id))?.id??null)!==clipboard.folderId)))return
 if(folderId!==null&&(!target.itemIds.includes(folderId)||!state.folders.some(f=>f.id===folderId)))return
 if(clipboard.mode==='copy'){
  if(copyIds.length!==ids.length||new Set(copyIds).size!==copyIds.length||copyIds.some(id=>owners.has(id)||state.shortcutIds.includes(id)))return
  const workspaces=state.workspaces.map(w=>w.id===workspaceId?{...w,itemIds:[...w.itemIds,...copyIds]}:w)
  const folders=planFolderMembership({...state,workspaces,shortcutIds:[...state.shortcutIds,...copyIds]},copyIds,folderId)
  return folders?{workspaces,folders}:undefined
 }
 const moved=planWorkspaceMove(state,ids,workspaceId)
 if(!moved)return
 const folders=planFolderMembership({...state,...moved},ids,folderId)
 return folders?{...moved,folders}:undefined
}

export function planFolderNesting(state:State,ids:string[],workspaceId:string,folderId:string|null){return planFolderParent(state.folders,state.workspaces.find(w=>w.id===workspaceId),ids,folderId)}
