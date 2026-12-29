import type { HomeWorkspace } from '../data/homeWorkspaces'
import { appName, type PanelId } from '../plugins/routes'
export type WindowApp = PanelId | 'finder'
export interface WindowLocation { workspaceId: string; folderId?: string; panelId?: PanelId; targetId?:string; sequence?:number }
export interface WindowRequest extends WindowLocation { sequence: number; windowId?: number; quit?: WindowApp }
export interface DesktopWindow extends WindowLocation {
  id: number
  spaceId: string
  browseWorkspaceId?:string
  browseFolderId?:string
  minimized: boolean
  maximized: boolean
  cascade: number
  title: string
}
export interface WindowState {
  windows: DesktopWindow[]
  nextId: number
}
export const maxWindows = 8
export const emptyWindows = (): WindowState => ({ windows: [], nextId: 1 })
export function activeWindow(state: WindowState, spaceId?:string): number | undefined {
  return [...state.windows].reverse().find(window => !window.minimized && (spaceId===undefined || window.spaceId===spaceId))?.id
}
const windowApp = (w: DesktopWindow): WindowApp => w.panelId ?? 'finder'

// Keep z-order for the Dock and frames. Menus display this snapshot front to back.
export function windowView(state: WindowState, spaceId: string, spaces: HomeWorkspace[]) {
  const active = activeWindow(state, spaceId)
  const windows = state.windows.map(w => ({
    ...w, app: windowApp(w), current: w.id === active,
    space: spaces.find(space => space.id === w.spaceId)?.name,
  }))
  const groups: Partial<Record<WindowApp, typeof windows>> = {}
  for (const w of windows) (groups[w.app] ??= []).push(w)
  const front = windows.find(w => w.current)
  return {
    windows, active, name: front && appName(front.panelId),
    forApp: (app?: WindowApp) => app ? groups[app] ?? [] : [],
  }
}
export type WindowView = ReturnType<typeof windowView>
export function activateWindow(state: WindowState, id: number): WindowState {
  const window = state.windows.find(w => w.id === id)
  if (!window) return state
  if (state.windows.at(-1)?.id === id && !window.minimized) return state
  return { ...state, windows: [...state.windows.filter(w => w.id !== id), { ...window, minimized: false }] }
}
// Tools are singletons across Spaces. Finder windows are keyed by their original location.
export function matchesWindow(window: DesktopWindow, location: WindowLocation) {
  return location.panelId ? window.panelId === location.panelId
    : !window.panelId && window.workspaceId === location.workspaceId && window.folderId === location.folderId
}
export function openWindow(state: WindowState, location: WindowLocation): WindowState {
  const existing = state.windows.find(window => matchesWindow(window, location))
  if (existing) {
    const updated=location.targetId?{...state,windows:state.windows.map(w=>w.id===existing.id?{...w,targetId:location.targetId,sequence:location.sequence}:w)}:state
    return activateWindow(updated, existing.id)
  }
  if (state.windows.length >= maxWindows) return state
  return {
    nextId: state.nextId + 1,
    windows: [...state.windows, { ...location, id: state.nextId, spaceId: location.workspaceId, cascade: state.nextId % 5, title: appName(location.panelId), minimized: false, maximized: false }],
  }
}
export function closeWindow(state: WindowState, id: number): WindowState {
  return { ...state, windows: state.windows.filter(w => w.id !== id) }
}
export function quitApplication(state: WindowState, app: WindowApp): WindowState {
  return { ...state, windows: state.windows.filter(w => windowApp(w) !== app) }
}
export function minimizeApplication(state: WindowState, app: WindowApp): WindowState {
  return { ...state, windows: state.windows.map(w => windowApp(w) === app ? { ...w, minimized: true } : w) }
}
export function updateWindow(state: WindowState, id: number, patch: Partial<Pick<DesktopWindow, 'minimized' | 'maximized' | 'title' | 'spaceId' | 'browseWorkspaceId' | 'browseFolderId'>>): WindowState {
  return { ...state, windows: state.windows.map(w => w.id === id ? { ...w, ...patch } : w) }
}

export function reconcileWindowSpaces(state:WindowState,ids:readonly string[],fallback:string):WindowState{
 if(!state.windows.some(w=>!ids.includes(w.spaceId)))return state
 return {...state,windows:state.windows.map(w=>ids.includes(w.spaceId)?w:{...w,spaceId:fallback})}
}
