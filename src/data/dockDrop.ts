import { maxDockItems } from '../types'

export type DockDropStatus = 'pinned' | 'reordered' | 'unchanged' | 'capacity'

export interface DockDropResult {
  status: DockDropStatus
  dockItemIds: string[]
}

export type DockDropHandler = (sourceId: string, targetId?: string, after?: boolean) => DockDropResult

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
