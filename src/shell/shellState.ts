import { inject, ref, type InjectionKey, type Ref } from 'vue'
import type { dockPointerTarget } from '../data/dockDrop'

export const compactShell: InjectionKey<Readonly<Ref<boolean>>> = Symbol()
export const useCompactShell = () => inject(compactShell, ref(false))

// Pointer capture keeps moves on the source, so share its preview with this shell's Dock.
export const dockPreview: InjectionKey<Ref<ReturnType<typeof dockPointerTarget>>> = Symbol()
export const useDockPreview = () => inject(dockPreview, ref())

export type Surface = 'desktop' | 'launchpad' | 'minimal'

export const primaryModifier = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? '⌘' : 'Ctrl+'

// A missing key and an explicit legacy "classic" choice are different.
// These are hints only. Switching surfaces never writes either storage key.
export function initialSurface(): Surface {
  try {
    if (JSON.parse(localStorage.getItem('inftab.desktop-mode.v1') ?? 'null') === false) return 'launchpad'
  } catch { /* Storage may be disabled. */ }
  return 'desktop'
}

export function hasWindowSession(): boolean {
  try {
    const windows = JSON.parse(sessionStorage.getItem('inftab.window-session.v1') ?? 'null')?.windows
    return Array.isArray(windows) && windows.length > 0
  } catch { return false }
}
