import { maxDockItems } from '../types'

export type DockDropStatus = 'pinned' | 'reordered' | 'unchanged' | 'capacity'

export interface DockDropResult {
  status: DockDropStatus
  dockItemIds: string[]
}

export type DockDropHandler = (sourceId: string, targetId?: string, after?: boolean) => DockDropResult

/** Native drag payload shared by the desktop, Finder and Dock surfaces. */
export const dockDragMime = 'application/x-inftab-dock'

export function setDockDragData(dataTransfer: DataTransfer, sourceId: string) {
  dataTransfer.setData(dockDragMime, sourceId)
}

// Browsers protect the payload until drop. Only the types are available during dragover.
export function hasDockDragData(dataTransfer?: DataTransfer | null) {
  return dataTransfer?.types?.some(type => type === dockDragMime || type === 'application/x-inftab-shortcuts')
}

// Measure the untransformed slot even while a previous reorder is settling.
export function slotBounds(el: HTMLElement) {
  const parent = el.offsetParent
  if (!el.offsetWidth || !(parent instanceof HTMLElement)) return el.getBoundingClientRect()
  const left = parent.getBoundingClientRect().left + parent.clientLeft + el.offsetLeft - parent.scrollLeft
  return { left, right: left + el.offsetWidth, width: el.offsetWidth }
}

export function dockPointerTarget(hit: Element | null, clientX: number) {
  if (!hit?.closest('.home-dock:not([inert])')) return
  const entry = hit.closest<HTMLElement>('.home-dock-entry')
  const target = entry ? entry.querySelector<HTMLElement>('[data-dock-item-id]') : hit.closest<HTMLElement>('[data-dock-item-id]')
  const bounds = target && slotBounds(entry ?? target)
  return { id: target?.dataset.dockItemId, after: !!bounds?.width && clientX > bounds.left + bounds.width / 2 }
}

export function readDockDragId(dataTransfer: DataTransfer | null | undefined): string | undefined {
  if (!dataTransfer) return
  const direct = dataTransfer.getData(dockDragMime).trim()
  if (direct) return direct
  const grouped = dataTransfer.getData('application/x-inftab-shortcuts')
  if (!grouped) return
  try {
    const value: unknown = JSON.parse(grouped)
    const id = Array.isArray(value) && typeof value[0] === 'string' ? value[0].trim() : ''
    return id || undefined
  } catch {
    return
  }
}

export function describeDockDrop(title: string, result: DockDropResult) {
  if (result.status === 'capacity') return `Dock 最多固定 ${maxDockItems} 个入口。`
  if (result.status === 'pinned') return `已将${title}固定到 Dock。`
  if (result.status === 'reordered') return `已调整${title}在 Dock 中的位置。`
  return `已保持${title}在 Dock 中的原顺序。`
}

export function applyDockDrop(currentIds: readonly string[], sourceId: string, targetId?: string, after = false, limit = maxDockItems): DockDropResult {
  const alreadyDocked = currentIds.includes(sourceId)
  if (!alreadyDocked && currentIds.length >= limit) return { status: 'capacity', dockItemIds: [...currentIds] }
  if (alreadyDocked && sourceId === targetId) return { status: 'unchanged', dockItemIds: [...currentIds] }

  const next = currentIds.filter(id => id !== sourceId)
  const targetIndex = targetId ? next.indexOf(targetId) : -1
  next.splice(targetIndex < 0 ? next.length : targetIndex + Number(after), 0, sourceId)
  const changed = next.length !== currentIds.length || next.some((id, index) => id !== currentIds[index])
  return { status: changed ? (alreadyDocked ? 'reordered' : 'pinned') : 'unchanged', dockItemIds: next }
}
