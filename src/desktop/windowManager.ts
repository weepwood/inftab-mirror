import type { HomeWorkspace } from '../data/homeWorkspaces'
import { appName, type PanelId } from '../plugins/routes'
export type WindowApp = PanelId | 'finder'
export interface WindowLocation { workspaceId: string; folderId?: string; panelId?: PanelId; targetId?:string; sequence?:number }
export type WindowAction = 'hide' | 'show' | 'quit' | 'minimize' | 'maximize'
export interface WindowRequest extends WindowLocation { sequence: number; windowId?: number; action?: WindowAction; app?: WindowApp }
// A step opens the app switcher. Zero means opening it from the menu.
export interface OverviewRequest { app?: WindowApp; step?: -1 | 0 | 1 }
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
  hidden: WindowApp[]
  nextId: number
}
export const maxWindows = 8
export const emptyWindows = (): WindowState => ({ windows: [], hidden: [], nextId: 1 })
const windowApp = (w: DesktopWindow): WindowApp => w.panelId ?? 'finder'
export function activeWindow(state: WindowState, spaceId?:string): number | undefined {
  return [...state.windows].reverse().find(w => !w.minimized && !state.hidden.includes(windowApp(w)) && (spaceId===undefined || w.spaceId===spaceId))?.id
}

// Keep z-order for the Dock and frames. Menus display this snapshot front to back.
export function windowView(state: WindowState, spaceId: string, spaces: HomeWorkspace[]) {
  const active = activeWindow(state, spaceId)
  const windows = state.windows.map(w => ({
    ...w, app: windowApp(w), current: w.id === active, hidden: state.hidden.includes(windowApp(w)),
    space: spaces.find(space => space.id === w.spaceId)?.name,
  }))
  const groups: Partial<Record<WindowApp, typeof windows>> = {}
  // Insert groups most recent first, keeping the original z-order within each app.
  for (const w of [...windows].reverse()) (groups[w.app] ??= []).unshift(w)
  const forApp = (app?: WindowApp) => app ? groups[app] ?? [] : []
  const apps = Object.values(groups).map(group => [...group].reverse().find(w => !w.minimized) ?? group.at(-1)!)
  const front = windows.find(w => w.current)
  // Rotate the oldest visible peer to the front so three or more windows all get a turn.
  const peers = forApp(front?.app).filter(w => !w.current && !w.minimized)
  return {
    windows, active, front, name: front && appName(front.panelId), apps, forApp,
    next: peers.find(w => w.spaceId === spaceId) ?? peers[0],
  }
}
export type WindowView = ReturnType<typeof windowView>
export function hideApplication(state: WindowState, app: WindowApp): WindowState {
  if (state.hidden.includes(app) || !state.windows.some(w => windowApp(w) === app)) return state
  return { ...state, hidden: [...state.hidden, app] }
}
export function showApplication(state: WindowState, app: WindowApp): WindowState {
  return state.hidden.includes(app) ? { ...state, hidden: state.hidden.filter(id => id !== app) } : state
}
export function activateWindow(state: WindowState, id: number): WindowState {
  const window = state.windows.find(w => w.id === id)
  if (!window) return state
  state = showApplication(state, windowApp(window))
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
    ...showApplication(state, location.panelId ?? 'finder'),
    nextId: state.nextId + 1,
    windows: [...state.windows, { ...location, id: state.nextId, spaceId: location.workspaceId, cascade: state.nextId % 5, title: appName(location.panelId), minimized: false, maximized: false }],
  }
}
export function closeWindow(state: WindowState, id: number): WindowState {
  const windows = state.windows.filter(w => w.id !== id)
  return { ...state, windows, hidden: state.hidden.filter(app => windows.some(w => windowApp(w) === app)) }
}
export function quitApplication(state: WindowState, app: WindowApp): WindowState {
  return { ...showApplication(state, app), windows: state.windows.filter(w => windowApp(w) !== app) }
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
