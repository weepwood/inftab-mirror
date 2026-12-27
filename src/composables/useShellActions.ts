import type { ComputedRef } from 'vue'
import { applyDockDrop, type DockDropResult } from '../data/dockDrop'
import type { LauncherItem } from '../types'
import type { useLocalWorkspace } from './useLocalWorkspace'

type Workspace = ReturnType<typeof useLocalWorkspace>
type ActionSource = Pick<Workspace,
  | 'preferences'
  | 'updatePreferences'
  | 'reorderLauncherItems'
  | 'setVisibleLauncherOrder'
>

export function useShellActions(source: ActionSource, items: ComputedRef<LauncherItem[]>) {
  function dockLauncherItem(id: string, targetId?: string, after = false): DockDropResult {
    const result = applyDockDrop(source.preferences.value.dockItemIds, id, targetId, after)
    if (result.status !== 'capacity' && result.status !== 'unchanged') {
      source.updatePreferences({ dockItemIds: result.dockItemIds })
    }
    return result
  }

  const visibleIds = () => items.value.map(item => item.id)

  return {
    dockLauncherItem,
    toggleDockItem(id: string) {
      const { dockItemIds } = source.preferences.value
      if (dockItemIds.includes(id)) {
        source.updatePreferences({ dockItemIds: dockItemIds.filter(itemId => itemId !== id) })
      } else {
        dockLauncherItem(id)
      }
    },
    reorderItems(sourceId: string, targetId: string) {
      source.reorderLauncherItems(sourceId, targetId, visibleIds())
    },
    moveLauncherItemByKeyboard(itemId: string, direction: -1 | 1) {
      const nextOrder = visibleIds()
      const currentIndex = nextOrder.indexOf(itemId)
      const nextIndex = currentIndex + direction
      if (currentIndex < 0 || nextOrder[nextIndex] === undefined) return
      nextOrder.splice(currentIndex, 1)
      nextOrder.splice(nextIndex, 0, itemId)
      source.setVisibleLauncherOrder(nextOrder)
    },
  }
}
